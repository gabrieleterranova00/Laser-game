// Fotone per iPhone: una cornice a schermo intero intorno al gioco.
//
// Il gioco vero resta sul sito (si aggiorna da solo, non serve rifare l'app). L'app serve per
// quello che Safari non permette a una pagina web:
//  - schermo intero automatico: niente barre di Safari, niente ora e batteria, niente trattino Home;
//  - sempre in orizzontale, anche con il blocco rotazione attivo;
//  - fotocamera senza la domanda di Safari a ogni partita;
//  - vibrazioni vere (non solo il "tic" dei tocchi) e suoni anche col silenzioso;
//  - schermo sempre acceso mentre giochi.

import SwiftUI
import Combine
import UIKit
import WebKit
import AVFoundation

/// Indirizzo del gioco.
private let gameURL = URL(string: "https://gabrieleterranova00.github.io/Laser-game/")!

@main
struct FotoneApp: App {
    var body: some Scene {
        WindowGroup {
            GameView()
                .ignoresSafeArea()
                .background(Color.black)
                .statusBarHidden(true)
                .persistentSystemOverlays(.hidden)
                .defersSystemGestures(on: .all)
                .onAppear {
                    Self.keepAwakeAndLoud()
                }
                .onReceive(NotificationCenter.default.publisher(for: UIApplication.didBecomeActiveNotification)) { _ in
                    Self.keepAwakeAndLoud()
                }
        }
    }

    /// Schermo sempre acceso e suoni anche col tasto del silenzioso (senza fermare la musica).
    static func keepAwakeAndLoud() {
        UIApplication.shared.isIdleTimerDisabled = true
        let session = AVAudioSession.sharedInstance()
        try? session.setCategory(.playback, mode: .default, options: [.mixWithOthers])
        try? session.setActive(true)
    }
}

/// Il browser senza bordi dentro cui gira il gioco.
struct GameView: UIViewRepresentable {
    func makeCoordinator() -> Coordinator {
        Coordinator()
    }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        // la fotocamera si vede dentro la pagina, non a tutto schermo come un video
        config.allowsInlineMediaPlayback = true
        config.allowsPictureInPictureMediaPlayback = false
        // suoni subito, senza aspettare un tocco
        config.mediaTypesRequiringUserActionForPlayback = []
        // anche su iPad la versione per telefono (tocchi), non quella "da computer"
        config.defaultWebpagePreferences.preferredContentMode = .mobile
        // il gioco riconosce l'app da qui (e da window.webkit.messageHandlers.fotone)
        config.applicationNameForUserAgent = "Mobile/15E148 Safari/604.1 FotoneApp/1"
        config.userContentController.add(context.coordinator, name: "fotone")

        let web = WKWebView(frame: .zero, configuration: config)
        web.uiDelegate = context.coordinator
        web.navigationDelegate = context.coordinator
        web.isOpaque = false
        web.backgroundColor = .black
        web.scrollView.backgroundColor = .black
        web.scrollView.bounces = false
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.allowsBackForwardNavigationGestures = false
        web.allowsLinkPreview = false
        if #available(iOS 16.4, *) {
            // per guardare dentro la pagina da Safari sul Mac (Sviluppo → iPhone)
            web.isInspectable = true
        }
        context.coordinator.web = web
        web.load(URLRequest(url: gameURL))
        return web
    }

    func updateUIView(_ web: WKWebView, context: Context) {}

    final class Coordinator: NSObject, WKUIDelegate, WKNavigationDelegate, WKScriptMessageHandler {
        weak var web: WKWebView?

        private let generators: [String: UIImpactFeedbackGenerator] = [
            "light": UIImpactFeedbackGenerator(style: .light),
            "medium": UIImpactFeedbackGenerator(style: .medium),
            "heavy": UIImpactFeedbackGenerator(style: .heavy),
            "rigid": UIImpactFeedbackGenerator(style: .rigid),
            "soft": UIImpactFeedbackGenerator(style: .soft),
        ]

        // MARK: fotocamera e sensori: sì senza chiedere ogni volta (iOS chiede una volta sola)

        func webView(_ webView: WKWebView,
                     requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                     initiatedByFrame frame: WKFrameInfo,
                     type: WKMediaCaptureType,
                     decisionHandler: @escaping (WKPermissionDecision) -> Void) {
            decisionHandler(origin.host == gameURL.host ? .grant : .prompt)
        }

        func webView(_ webView: WKWebView,
                     requestDeviceOrientationAndMotionPermissionFor origin: WKSecurityOrigin,
                     initiatedByFrame frame: WKFrameInfo,
                     decisionHandler: @escaping (WKPermissionDecision) -> Void) {
            decisionHandler(origin.host == gameURL.host ? .grant : .prompt)
        }

        // MARK: link esterni (es. WhatsApp, GitHub) si aprono fuori dall'app

        func webView(_ webView: WKWebView,
                     decidePolicyFor navigationAction: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            guard let url = navigationAction.request.url else {
                decisionHandler(.allow)
                return
            }
            let mainFrame = navigationAction.targetFrame?.isMainFrame ?? true
            let scheme = url.scheme?.lowercased() ?? ""
            let ours = url.host == gameURL.host || ["about", "blob", "data"].contains(scheme)
            if mainFrame && !ours {
                UIApplication.shared.open(url)
                decisionHandler(.cancel)
                return
            }
            decisionHandler(.allow)
        }

        func webView(_ webView: WKWebView,
                     createWebViewWith configuration: WKWebViewConfiguration,
                     for navigationAction: WKNavigationAction,
                     windowFeatures: WKWindowFeatures) -> WKWebView? {
            if let url = navigationAction.request.url {
                if url.host == gameURL.host {
                    webView.load(URLRequest(url: url))
                } else {
                    UIApplication.shared.open(url)
                }
            }
            return nil
        }

        // MARK: senza rete o se iOS chiude la pagina per memoria

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            let e = error as NSError
            // -999: caricamento sostituito da un altro (es. aggiornamento di versione): niente di grave
            guard e.domain == NSURLErrorDomain, e.code != NSURLErrorCancelled else { return }
            webView.loadHTMLString(Self.offlinePage, baseURL: nil)
        }

        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            webView.load(URLRequest(url: gameURL))
        }

        private static let offlinePage = """
        <!DOCTYPE html><html lang="it"><head><meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
        <style>
        html,body{margin:0;height:100%;background:#101319;color:#e9edf5;font:17px/1.5 -apple-system,system-ui,sans-serif}
        body{display:grid;place-items:center;text-align:center;padding:24px;box-sizing:border-box}
        h1{font-size:22px;margin:0 0 8px}p{margin:0 0 20px;color:#9aa4b6}
        a{display:inline-block;padding:14px 28px;border-radius:14px;background:#33e1c1;color:#101319;font-weight:700;text-decoration:none}
        </style></head><body><div>
        <h1>Nessuna connessione</h1>
        <p>Fotone ha bisogno di internet per collegare i telefoni.<br>Controlla il Wi-Fi o i dati e riprova.</p>
        <a href="\(gameURL.absoluteString)">Riprova</a>
        </div></body></html>
        """

        // MARK: vibrazioni chieste dal gioco

        /// Il gioco manda { p: [[ritardo ms, "light"|"medium"|"heavy"|"rigid"|"soft", forza 0…1], …] }
        func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
            guard let body = message.body as? [String: Any], let pulses = body["p"] as? [[Any]] else { return }
            for pulse in pulses.prefix(12) where pulse.count >= 2 {
                let delay = (pulse[0] as? NSNumber)?.doubleValue ?? 0
                let style = pulse[1] as? String ?? "medium"
                let power = pulse.count > 2 ? ((pulse[2] as? NSNumber)?.doubleValue ?? 1) : 1
                guard let generator = generators[style] ?? generators["medium"] else { continue }
                let fire = {
                    generator.impactOccurred(intensity: CGFloat(max(0.1, min(1, power))))
                    generator.prepare()
                }
                if delay <= 0 {
                    fire()
                } else {
                    DispatchQueue.main.asyncAfter(deadline: .now() + min(delay, 3000) / 1000, execute: fire)
                }
            }
        }
    }
}
