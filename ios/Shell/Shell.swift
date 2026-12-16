// Pencil's shell: the whole of the iPhone app that isn't the screens, apart from App.swift.
//
// It began as the file my apps share (APPS/app-store/shell/Shell.swift) and has been cut down to what
// Pencil does. It shows the bundled screens in a web view, lends them the share sheet, a tick on score
// keys, the camera for the scan screen's frame and the phone's position for nearby courses, keeps the
// screen on while scoring, shows the round on the lock screen and passes it to the watch (WatchLink.swift), opens links in Safari or Mail, signs in with Apple or Google for
// the optional account (SignIn.swift), and keeps a copy of what the screens have saved.
// A screen can ask it for nothing else.
import UIKit
import WebKit
import AVFoundation
import CoreLocation

/// Where the bundled screens live and what they call the app. App.swift fills one in.
struct ShellConfig {
    /// The object screens talk to: `window.<bridge>.postMessage(json)`.
    let bridge: String
    /// Where the bundled screens appear to live: app://<host><root>...
    let host: String
    let root: String
    /// The first page.
    let start: String
    let background: UIColor
}

/// Shows the app's own bundled screens in a web view and gives them the few things a page can't do alone.
final class Shell: UIViewController, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler, CLLocationManagerDelegate {
    static let scheme = "app"

    let config: ShellConfig
    private(set) var web: WKWebView!
    private let tick = UISelectionFeedbackGenerator()
    private let tap = UIImpactFeedbackGenerator(style: .light)
    private let note = UINotificationFeedbackGenerator()

    // "Courses near me": one reading at a time, to the nearest kilometre or so.
    private lazy var places: CLLocationManager = {
        let manager = CLLocationManager()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyKilometer
        return manager
    }()
    private var asking: [Int] = []
    /// Continue with Apple or Google, while it is under way (SignIn.swift).
    private var signingIn: SignIn?

    init(config: ShellConfig) {
        self.config = config
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    func url(_ path: String) -> URL { URL(string: "\(Shell.scheme)://\(config.host)\(path)")! }

    // Pencil is dark only: light figures in the status bar.
    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    // MARK: Screen

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = config.background

        let setup = WKWebViewConfiguration()
        setup.setURLSchemeHandler(Pages(config: config), forURLScheme: Shell.scheme)
        setup.dataDetectorTypes = []
        // The scan screen's frame shows the camera in place, not full screen, and needs no tap to start.
        setup.allowsInlineMediaPlayback = true
        setup.mediaTypesRequiringUserActionForPlayback = []
        let content = setup.userContentController
        content.add(self, name: "shell")
        // What the screens call the app, and the phone's position asked for through the app, so the phone
        // shows one prompt of its own and the web view none.
        let bridge = """
        (() => {
          const out = window.webkit.messageHandlers.shell;
          window.\(config.bridge) = { postMessage: s => out.postMessage(String(s)), onmessage: null };
          const waiting = {};
          let n = 0;
          const place = {
            getCurrentPosition(done, failed) {
              const id = ++n;
              waiting[id] = [done, failed];
              out.postMessage(JSON.stringify({ type: 'locate', id }));
            },
            watchPosition() { return 0; },
            clearWatch() {}
          };
          try { Object.defineProperty(navigator, 'geolocation', { value: place, configurable: true }); } catch (e) {}
          window.__place = (id, lat, lng) => {
            const pair = waiting[id];
            delete waiting[id];
            if (!pair) return;
            if (lat == null) { if (pair[1]) pair[1]({ code: 1, message: 'No position' }); }
            else pair[0]({ coords: { latitude: lat, longitude: lng, accuracy: 1000 }, timestamp: Date.now() });
          };
        })();
        """
        var scripts = [Shell.restoreScript(), bridge]
        #if DEBUG
        // For checks in the simulator: `-seed` starts with a player already set up, so any screen can be opened.
        if ProcessInfo.processInfo.arguments.contains("-seed") {
            scripts.append(#"try { if (!localStorage.getItem('pencil.v1')) localStorage.setItem('pencil.v1', JSON.stringify({ v: 1, me: { name: 'Sam', hcp: 12.4 }, settings: {}, rounds: [], courses: {}, friends: [], current: null, seen: '1.0.0' })); } catch (e) {}"#)
        }
        #endif
        for source in scripts where !source.isEmpty {
            content.addUserScript(WKUserScript(source: source, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }

        web = WKWebView(frame: view.bounds, configuration: setup)
        web.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        web.navigationDelegate = self
        web.uiDelegate = self
        web.isOpaque = false
        web.backgroundColor = config.background
        web.scrollView.backgroundColor = config.background
        // The screens keep clear of the notch and home bar themselves.
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.scrollView.bounces = false
        web.allowsBackForwardNavigationGestures = true
        web.allowsLinkPreview = false
        #if DEBUG
        web.isInspectable = true
        #endif
        view.addSubview(web)
        web.load(URLRequest(url: url(config.start)))
        #if DEBUG
        probe()
        #endif

        // Scores from the watch go to the screens, and the screens hear when a watch comes or goes.
        WatchLink.shared.deliver = { [weak self] edits in self?.send(["type": "watch", "edits": edits]) }
        WatchLink.shared.changed = { [weak self] in self?.sendInfo() }

        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(resigned), name: UIApplication.willResignActiveNotification, object: nil)
        center.addObserver(self, selector: #selector(active), name: UIApplication.didBecomeActiveNotification, object: nil)
    }

    // Location or the camera may have been switched in Settings while the app was away.
    @objc private func active() { sendInfo() }
    @objc private func resigned() { keepStorage() }

    #if DEBUG
    // For checks in the simulator, which has no way to look inside the page: `-probe` writes what the page
    // is and what it and the app can reach to Documents/probe.txt. Not in a release build.
    private var probed: [String] = []

    private func probe() {
        guard ProcessInfo.processInfo.arguments.contains("-probe") else { return }
        let file = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("probe.txt")
        let address = "https://icant.golf/api/courses?limit=1"
        let note: (String) -> Void = { [weak self] line in
            guard let self else { return }
            self.probed.append(line)
            try? self.probed.joined(separator: "\n").write(to: file, atomically: true, encoding: .utf8)
        }
        note("started")
        let script = """
        const out = {};
        const look = (k, f) => { try { out[k] = f(); } catch (e) { out[k] = 'threw: ' + e; } };
        look('href', () => location.href);
        look('secure', () => window.isSecureContext);
        look('camera', () => !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia));
        look('bridge', () => typeof window.\(config.bridge));
        look('saved', () => Object.keys(localStorage));
        look('text', () => document.body.innerText.replace(/\\s+/g, ' ').slice(0, 200));
        try { const r = await fetch('\(address)'); out.fetch = r.status + ' ' + (await r.text()).slice(0, 100); } catch (e) { out.fetch = 'failed: ' + e; }
        return JSON.stringify(out);
        """
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in
            self?.web.callAsyncJavaScript(script, arguments: [:], in: nil, in: .page) { result in
                switch result {
                case .success(let value): note("page: \(value)")
                case .failure(let error): note("page failed: \(error)")
                }
            }
            URLSession.shared.dataTask(with: URL(string: address)!) { data, response, error in
                let status = (response as? HTTPURLResponse)?.statusCode ?? 0
                let body = String(data: data ?? Data(), encoding: .utf8)?.prefix(100) ?? ""
                DispatchQueue.main.async { note("app: \(status) \(error?.localizedDescription ?? "") \(body)") }
            }.resume()
        }
    }
    #endif

    // MARK: Messages

    /// To the screens: arrives as `<bridge>.onmessage({ data: json })`.
    func send(_ message: [String: Any]) {
        guard isViewLoaded,
              let json = try? JSONSerialization.data(withJSONObject: message),
              let text = String(data: json, encoding: .utf8),
              let quoted = try? JSONSerialization.data(withJSONObject: text, options: .fragmentsAllowed),
              let literal = String(data: quoted, encoding: .utf8) else { return }
        run("(() => { const a = window.\(config.bridge); if (a && typeof a.onmessage === 'function') a.onmessage({ data: \(literal) }); })()")
    }

    /// Runs a line of script in the page.
    func run(_ script: String) {
        guard isViewLoaded else { return }
        web.evaluateJavaScript(script, completionHandler: nil)
    }

    private var placeAllowed: Bool {
        let status = places.authorizationStatus
        return status == .authorizedWhenInUse || status == .authorizedAlways
    }

    /// The app's version, and whether location and the camera are already allowed.
    private func sendInfo() {
        send([
            "type": "info",
            "version": Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "",
            "location": placeAllowed,
            "camera": AVCaptureDevice.authorizationStatus(for: .video) == .authorized,
            // The ways into an account the app can do itself (email is always there).
            "signIn": SignIn.providers,
            // A paired watch has Pencil on it: the screens then send the round for it (WatchLink.swift).
            "watch": WatchLink.shared.hasWatch,
        ])
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        // Only the app's own screens are ever the main frame: anything else opens in Safari.
        guard message.frameInfo.isMainFrame, web.url?.scheme == Shell.scheme,
              let text = message.body as? String, let data = text.data(using: .utf8),
              let msg = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let type = msg["type"] as? String else { return }
        switch type {
        case "hello":
            sendInfo()
            // Scores tapped on the watch while there was no page to take them.
            WatchLink.shared.flush()
        case "share":
            share([msg["text"] as? String ?? ""])
        case "shareFile":
            shareFile(name: msg["name"] as? String ?? "", mime: msg["mime"] as? String ?? "", data: msg["data"] as? String ?? "")
        case "awake":
            // While the hole-by-hole screen is open, unless the player chose Auto-lock.
            UIApplication.shared.isIdleTimerDisabled = msg["on"] as? Bool ?? false
        case "haptic":
            // A tick by default (score keys), a light tap for a button, and the phone's own "done" and "no".
            switch msg["kind"] as? String {
            case "tap": tap.impactOccurred()
            case "ok": note.notificationOccurred(.success)
            case "no": note.notificationOccurred(.error)
            default: tick.selectionChanged()
            }
        case "review":
            // The page has seen real use: the App Store's own review sheet, if iOS shows it.
            StoreReview.ask(from: self)
        case "forget":
            // Settings, Erase: the last file handed to the share sheet goes too, and so does the copy of
            // what the screens had saved (a fresh one is written when the app next leaves the front).
            try? FileManager.default.removeItem(at: FileManager.default.temporaryDirectory.appendingPathComponent("shared", isDirectory: true))
            try? FileManager.default.removeItem(at: Shell.storageFile)
        case "live":
            // The round being played, on the lock screen (nothing: none is on).
            LiveRound.show(msg["round"] as? [String: Any])
        case "watch":
            // The same round for the watch, with every hole and score (nothing: none is on).
            WatchLink.shared.show(msg["round"] as? [String: Any])
        case "watchSeen":
            // The screens have taken the watch's scores up to this one.
            if let n = (msg["n"] as? NSNumber)?.doubleValue { WatchLink.shared.seen(n) }
        case "locate":
            if let id = (msg["id"] as? NSNumber)?.intValue { locate(id) }
        case "signIn":
            // Continue with Apple or Google: the provider's token goes back to the page, which sends it to the server.
            let signIn = SignIn(window: view.window)
            signingIn = signIn
            signIn.start(msg["provider"] as? String ?? "") { [weak self] answer in
                self?.send(answer)
                self?.signingIn = nil
            }
        default:
            break
        }
    }

    // MARK: Sharing

    private func share(_ items: [Any]) {
        guard presentedViewController == nil else { return }
        let sheet = UIActivityViewController(activityItems: items, applicationActivities: nil)
        sheet.popoverPresentationController?.sourceView = view
        sheet.popoverPresentationController?.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.maxY - 80, width: 1, height: 1)
        present(sheet, animated: true)
    }

    /// A card picture, the spreadsheet export or a backup, written to the app's temporary folder and handed
    /// to the share sheet. Only those three kinds of file, and only one is kept at a time.
    private func shareFile(name: String, mime: String, data: String) {
        let kinds = ["image/png": "png", "text/csv": "csv", "application/json": "json"]
        guard let ext = kinds[mime], data.count < 12 * 1024 * 1024, let bytes = Data(base64Encoded: data), !bytes.isEmpty else { return }
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("shared", isDirectory: true)
        try? FileManager.default.removeItem(at: folder)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: " _-"))
        var stem = String((name as NSString).deletingPathExtension.unicodeScalars.filter { allowed.contains($0) })
        stem = String(stem.trimmingCharacters(in: .whitespaces).prefix(60))
        let file = folder.appendingPathComponent((stem.isEmpty ? "pencil" : stem) + "." + ext)
        guard (try? bytes.write(to: file, options: .atomic)) != nil else { return }
        share([file])
    }

    // MARK: Position

    private func locate(_ id: Int) {
        switch places.authorizationStatus {
        case .denied, .restricted:
            answer([id], with: nil)
        case .notDetermined:
            asking.append(id)
            places.requestWhenInUseAuthorization()
        default:
            asking.append(id)
            places.requestLocation()
        }
    }

    private func answer(_ ids: [Int], with place: CLLocation?) {
        for id in ids {
            if let at = place?.coordinate { run("window.__place && __place(\(id), \(at.latitude), \(at.longitude))") }
            else { run("window.__place && __place(\(id), null, null)") }
        }
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        sendInfo()
        guard !asking.isEmpty else { return }
        switch manager.authorizationStatus {
        case .notDetermined: break
        case .denied, .restricted:
            let ids = asking
            asking = []
            answer(ids, with: nil)
        default: manager.requestLocation()
        }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        let ids = asking
        asking = []
        answer(ids, with: locations.last)
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        let ids = asking
        asking = []
        answer(ids, with: nil)
    }

    // MARK: The camera in the scan screen's frame

    // The phone asks the player once, in its own words. After that the app's own screens may have the
    // camera, and only the camera: never the microphone, and never any other page.
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        let own = origin.`protocol` == Shell.scheme && origin.host == config.host && frame.isMainFrame
        decisionHandler(own && type == .camera ? .grant : .deny)
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in self?.sendInfo() }
    }

    // MARK: Leaving the app's screens

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else { return decisionHandler(.cancel) }
        if url.scheme == Shell.scheme || url.scheme == "about" { return decisionHandler(.allow) }
        if let frame = navigationAction.targetFrame, !frame.isMainFrame { return decisionHandler(.allow) }
        leave(to: url)
        decisionHandler(.cancel)
    }

    // A link that asks for a new window (Privacy, Terms, the map credit) opens outside the app too.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url, url.scheme != Shell.scheme { leave(to: url) }
        return nil
    }

    /// Opens a link outside the app. With no mail app set up, an email link would do nothing, so the
    /// address is shown instead.
    private func leave(to url: URL) {
        guard url.scheme == "https" || url.scheme == "mailto" else { return }
        UIApplication.shared.open(url) { [weak self] opened in
            guard !opened, url.scheme == "mailto", let self, self.presentedViewController == nil else { return }
            let address = URLComponents(url: url, resolvingAgainstBaseURL: false)?.path ?? ""
            guard !address.isEmpty else { return }
            let alert = UIAlertController(title: "No mail app is set up", message: "Email \(address) from any device.", preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "Copy address", style: .default) { _ in UIPasteboard.general.string = address })
            alert.addAction(UIAlertAction(title: "OK", style: .cancel))
            self.present(alert, animated: true)
        }
    }

    /// iOS ended the page's process to free memory: start the page again.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        if webView.url == nil { webView.load(URLRequest(url: url(config.start))) } else { webView.reload() }
    }

    // MARK: Keeping what the screens store

    // The screens keep rounds, courses and settings in web storage, which iOS may clear when the phone runs
    // short of space. Each time the app leaves the front, a copy of that storage goes in one file in the
    // app's own folder (Application Support/storage.json, which is in the phone's backup). At launch, if the
    // page's storage is found empty, the copy is put back before the page runs. It is data only: the saved
    // text is parsed as JSON and set as storage values, never run. Nothing is sent anywhere.
    private static var storageFile: URL {
        let folder = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder.appendingPathComponent("storage.json")
    }

    private static func restoreScript() -> String {
        // Read as JSON, written out again, and handed to the page as one quoted string for JSON.parse:
        // whatever the file holds, it can only become values.
        guard let data = try? Data(contentsOf: storageFile),
              let saved = (try? JSONSerialization.jsonObject(with: data)) as? [String: String], !saved.isEmpty,
              let clean = try? JSONSerialization.data(withJSONObject: saved),
              let text = String(data: clean, encoding: .utf8),
              let quoted = try? JSONSerialization.data(withJSONObject: text, options: .fragmentsAllowed),
              let literal = String(data: quoted, encoding: .utf8) else { return "" }
        return "(() => { try { if (!localStorage.length) { const s = JSON.parse(\(literal)); for (const k in s) localStorage.setItem(k, s[k]); } } catch (e) {} })();"
    }

    func keepStorage() {
        guard isViewLoaded, web.url?.scheme == Shell.scheme else { return }
        web.evaluateJavaScript("JSON.stringify(localStorage)") { value, _ in
            guard let text = value as? String, text.hasPrefix("{"), text.count > 2, let data = text.data(using: .utf8) else { return }
            try? data.write(to: Shell.storageFile, options: .atomic)
        }
    }
}

/// Serves the bundled web folder to the web view.
final class Pages: NSObject, WKURLSchemeHandler {
    private let config: ShellConfig
    private let folder: URL
    // The kinds of file in the folder.
    private static let types = [
        "html": "text/html; charset=utf-8", "js": "text/javascript; charset=utf-8", "css": "text/css; charset=utf-8",
        "woff2": "font/woff2", "txt": "text/plain; charset=utf-8",
    ]

    init(config: ShellConfig) {
        self.config = config
        folder = Bundle.main.resourceURL!.appendingPathComponent("web", isDirectory: true).standardizedFileURL
    }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, let file = file(for: url.path), let data = try? Data(contentsOf: file) else {
            return task.didFailWithError(URLError(.fileDoesNotExist))
        }
        let type = Pages.types[file.pathExtension.lowercased()] ?? "application/octet-stream"
        let headers = ["Content-Type": type, "Content-Length": String(data.count), "Cache-Control": "no-cache"]
        guard let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers) else {
            return task.didFailWithError(URLError(.badServerResponse))
        }
        task.didReceive(response)
        task.didReceive(data)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}

    private func file(for path: String) -> URL? {
        guard path.hasPrefix(config.root) else { return nil }
        var rest = String(path.dropFirst(config.root.count))
        if rest.isEmpty || rest.hasSuffix("/") { rest += "index.html" }
        let file = folder.appendingPathComponent(rest).standardizedFileURL
        var isFolder: ObjCBool = false
        if file.path.hasPrefix(folder.path + "/"), FileManager.default.fileExists(atPath: file.path, isDirectory: &isFolder), !isFolder.boolValue { return file }
        return nil
    }
}

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        StoreUpdate.watch()
        // Before any screen: the watch can wake the app to hand it scores.
        WatchLink.shared.start()
        return true
    }

    func application(_ application: UIApplication, configurationForConnecting connectingSceneSession: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let scene = UISceneConfiguration(name: "Default", sessionRole: connectingSceneSession.role)
        scene.delegateClass = SceneDelegate.self
        return scene
    }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        var config = App.config
        #if DEBUG
        // For checks in the simulator: `simctl launch <device> <bundle> -page '/#/courses'`.
        let args = ProcessInfo.processInfo.arguments
        if let at = args.firstIndex(of: "-page"), at + 1 < args.count, args[at + 1].hasPrefix("/") {
            config = ShellConfig(bridge: config.bridge, host: config.host, root: config.root, start: args[at + 1], background: config.background)
        }
        #endif
        let window = UIWindow(windowScene: scene)
        window.overrideUserInterfaceStyle = .dark
        window.backgroundColor = config.background
        window.rootViewController = Shell(config: config)
        window.makeKeyAndVisible()
        self.window = window
    }
}
