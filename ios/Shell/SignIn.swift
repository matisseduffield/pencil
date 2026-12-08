import AuthenticationServices
import CryptoKit
import UIKit

/// Continue with Apple and Continue with Google, for the optional account
/// (src/app/50-account.js). Each hands the page the provider's ID token, which the page
/// sends to our server to be checked; nothing is kept here.
///
/// Apple: the phone's own Sign in with Apple sheet, with a fresh nonce whose hash
/// Apple signs into the token. Google: Google's sign-in page in a system browser
/// sheet (no SDK), with PKCE, for our iOS OAuth client (not a secret). Without a
/// client id the app offers Apple and email only.
@MainActor
final class SignIn: NSObject, ASAuthorizationControllerDelegate, ASAuthorizationControllerPresentationContextProviding, ASWebAuthenticationPresentationContextProviding {
    /// Our Google iOS client: "<number>-<id>.apps.googleusercontent.com". Empty: no Google.
    static let googleClient = "444826735044-5suuf1n9s7u6mtc8jbruvbss9b681us7.apps.googleusercontent.com"

    static var providers: [String] { googleClient.isEmpty ? ["apple"] : ["apple", "google"] }

    private weak var window: UIWindow?
    private var done: (([String: Any]) -> Void)?
    private var nonce = ""
    private var webSession: ASWebAuthenticationSession?

    init(window: UIWindow?) { self.window = window }

    func start(_ provider: String, done: @escaping ([String: Any]) -> Void) {
        self.done = done
        switch provider {
        case "apple": apple()
        case "google" where !SignIn.googleClient.isEmpty: google()
        default: finish(provider, error: "unavailable")
        }
    }

    private func finish(_ provider: String, token: String? = nil, nonce: String? = nil, error: String? = nil) {
        var answer: [String: Any] = ["type": "signIn", "provider": provider]
        if let token { answer["idToken"] = token }
        if let nonce { answer["nonce"] = nonce }
        if let error { answer["error"] = error }
        done?(answer)
        done = nil
        webSession = nil
    }

    private static func random(_ count: Int) -> String {
        var bytes = [UInt8](repeating: 0, count: count)
        _ = SecRandomCopyBytes(kSecRandomDefault, count, &bytes)
        return Data(bytes).base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
    private static func sha256Hex(_ s: String) -> String { SHA256.hash(data: Data(s.utf8)).map { String(format: "%02x", $0) }.joined() }

    // MARK: Apple

    private func apple() {
        nonce = SignIn.random(32)
        let request = ASAuthorizationAppleIDProvider().createRequest()
        request.requestedScopes = [.email]
        request.nonce = SignIn.sha256Hex(nonce)
        let controller = ASAuthorizationController(authorizationRequests: [request])
        controller.delegate = self
        controller.presentationContextProvider = self
        controller.performRequests()
    }

    nonisolated func authorizationController(controller: ASAuthorizationController, didCompleteWithAuthorization authorization: ASAuthorization) {
        let token = (authorization.credential as? ASAuthorizationAppleIDCredential)?.identityToken.flatMap { String(data: $0, encoding: .utf8) }
        MainActor.assumeIsolated {
            if let token { finish("apple", token: token, nonce: nonce) } else { finish("apple", error: "unavailable") }
        }
    }

    nonisolated func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: Error) {
        let cancelled = (error as? ASAuthorizationError)?.code == .canceled
        MainActor.assumeIsolated { finish("apple", error: cancelled ? "cancel" : "unavailable") }
    }

    nonisolated func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
        MainActor.assumeIsolated { window ?? UIWindow() }
    }

    // MARK: Google

    private func google() {
        let client = SignIn.googleClient
        // Google's redirect for an iOS client: the client id turned round, as a scheme.
        let scheme = "com.googleusercontent.apps." + client.replacingOccurrences(of: ".apps.googleusercontent.com", with: "")
        let redirect = scheme + ":/oauth"
        let verifier = SignIn.random(48)
        let challenge = Data(SHA256.hash(data: Data(verifier.utf8))).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
        let state = SignIn.random(16)
        var url = URLComponents(string: "https://accounts.google.com/o/oauth2/v2/auth")!
        url.queryItems = [
            .init(name: "client_id", value: client),
            .init(name: "redirect_uri", value: redirect),
            .init(name: "response_type", value: "code"),
            .init(name: "scope", value: "openid email"),
            .init(name: "code_challenge", value: challenge),
            .init(name: "code_challenge_method", value: "S256"),
            .init(name: "state", value: state),
            .init(name: "prompt", value: "select_account"),
        ]
        let session = ASWebAuthenticationSession(url: url.url!, callbackURLScheme: scheme) { [weak self] back, error in
            Task { @MainActor in
                guard let self else { return }
                if let error = error as? ASWebAuthenticationSessionError, error.code == .canceledLogin { return self.finish("google", error: "cancel") }
                guard let back, let items = URLComponents(url: back, resolvingAgainstBaseURL: false)?.queryItems,
                      items.first(where: { $0.name == "state" })?.value == state,
                      let code = items.first(where: { $0.name == "code" })?.value else { return self.finish("google", error: "unavailable") }
                self.exchange(code: code, verifier: verifier, redirect: redirect, client: client)
            }
        }
        session.presentationContextProvider = self
        session.prefersEphemeralWebBrowserSession = false
        webSession = session
        if !session.start() { finish("google", error: "unavailable") }
    }

    /// The code for Google's ID token. An iOS client has no secret: PKCE stands in.
    private func exchange(code: String, verifier: String, redirect: String, client: String) {
        var request = URLRequest(url: URL(string: "https://oauth2.googleapis.com/token")!)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        var form = URLComponents()
        form.queryItems = [
            .init(name: "code", value: code), .init(name: "client_id", value: client),
            .init(name: "code_verifier", value: verifier), .init(name: "redirect_uri", value: redirect),
            .init(name: "grant_type", value: "authorization_code"),
        ]
        request.httpBody = form.percentEncodedQuery?.data(using: .utf8)
        URLSession.shared.dataTask(with: request) { data, _, _ in
            let token = data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }?["id_token"] as? String
            Task { @MainActor in
                if let token { self.finish("google", token: token) } else { self.finish("google", error: "unavailable") }
            }
        }.resume()
    }

    nonisolated func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        MainActor.assumeIsolated { window ?? UIWindow() }
    }
}
