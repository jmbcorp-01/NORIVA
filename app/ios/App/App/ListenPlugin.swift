import AVFoundation
import Capacitor
import Foundation
import MediaPlayer

/// 웹소설 듣기 (웹 이름 NorivaListen). 웹 화면(web/src/lib/listen-player.ts)이 읽을 덩어리 목록을 주면
/// 아이폰의 기기 목소리(AVSpeechSynthesizer)로 차례로 읽어요. 기기 목소리라 돈이 들지 않아요.
/// - 화면을 꺼도 계속 읽어요 (Info.plist의 UIBackgroundModes: audio).
/// - 잠금 화면·블루투스 이어폰·스마트 안경의 멈춤/넘기기가 여기로 와요 (MPRemoteCommandCenter).
/// - 어디를 읽는지(index), 다 읽었는지(done), 멈췄는지(state)를 웹에 알려요.
@objc(ListenPlugin)
public class ListenPlugin: CAPPlugin, CAPBridgedPlugin, AVSpeechSynthesizerDelegate {
    public let identifier = "ListenPlugin"
    public let jsName = "NorivaListen"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "play", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pause", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "resume", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "seek", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setRate", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
    ]

    private let synth = AVSpeechSynthesizer()
    private var items: [String] = []
    private var index = 0
    private var rate: Double = 1
    private var lang = "ko-KR"
    private var title = ""
    private var subtitle = ""
    private var playing = false
    private var active = false
    private var current: AVSpeechUtterance?
    private var resumeAfterInterruption = false

    override public func load() {
        synth.delegate = self
        let rc = MPRemoteCommandCenter.shared()
        rc.playCommand.addTarget { [weak self] _ in self?.resumeNow(); return .success }
        rc.pauseCommand.addTarget { [weak self] _ in self?.pauseNow(); return .success }
        rc.togglePlayPauseCommand.addTarget { [weak self] _ in
            guard let self else { return .commandFailed }
            if self.playing { self.pauseNow() } else { self.resumeNow() }
            return .success
        }
        rc.nextTrackCommand.addTarget { [weak self] _ in
            guard let self else { return .commandFailed }
            self.seekNow(self.index + 1)
            return .success
        }
        rc.previousTrackCommand.addTarget { [weak self] _ in
            guard let self else { return .commandFailed }
            self.seekNow(self.index - 1)
            return .success
        }
        let nc = NotificationCenter.default
        nc.addObserver(self, selector: #selector(interrupted(_:)), name: AVAudioSession.interruptionNotification, object: nil)
        nc.addObserver(self, selector: #selector(routeChanged(_:)), name: AVAudioSession.routeChangeNotification, object: nil)
    }

    // MARK: 웹에서 부르는 기능

    @objc func play(_ call: CAPPluginCall) {
        let list = call.getArray("items", String.self) ?? []
        if list.isEmpty {
            call.reject("items")
            return
        }
        let start = call.getInt("start") ?? 0
        let r = call.getDouble("rate") ?? 1
        let l = call.getString("lang") ?? "ko-KR"
        let t = call.getString("title") ?? "NORIVA"
        let s = call.getString("subtitle") ?? ""
        DispatchQueue.main.async {
            self.items = list
            self.index = max(0, min(start, list.count - 1))
            self.rate = r
            self.lang = l
            self.title = t
            self.subtitle = s
            self.active = true
            self.playing = true
            self.activateSession()
            self.speakCurrent()
            call.resolve()
        }
    }

    @objc func pause(_ call: CAPPluginCall) {
        DispatchQueue.main.async { self.pauseNow(); call.resolve() }
    }

    @objc func resume(_ call: CAPPluginCall) {
        DispatchQueue.main.async { self.resumeNow(); call.resolve() }
    }

    @objc func seek(_ call: CAPPluginCall) {
        let i = call.getInt("index") ?? 0
        DispatchQueue.main.async { self.seekNow(i); call.resolve() }
    }

    @objc func setRate(_ call: CAPPluginCall) {
        let r = call.getDouble("rate") ?? 1
        DispatchQueue.main.async {
            self.rate = r
            if self.playing { self.speakCurrent() }
            call.resolve()
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        DispatchQueue.main.async { self.stopNow(); call.resolve() }
    }

    // MARK: 읽기

    /// 웹의 속도(0.8~2배)를 기기 목소리 속도로. 기본 0.5에서 1배 오를 때 0.2씩 빨라져요 (2배도 알아듣게)
    private func voiceRate() -> Float {
        let v = Float(AVSpeechUtteranceDefaultSpeechRate) + Float(rate - 1) * 0.2
        return min(max(v, AVSpeechUtteranceMinimumSpeechRate), AVSpeechUtteranceMaximumSpeechRate)
    }

    private func speakCurrent() {
        guard playing, index < items.count else { updateNowPlaying(); return }
        current = nil
        if synth.isSpeaking { synth.stopSpeaking(at: .immediate) }
        let u = AVSpeechUtterance(string: items[index])
        u.voice = AVSpeechSynthesisVoice(language: lang)
        u.rate = voiceRate()
        current = u
        synth.speak(u)
        updateNowPlaying()
        notifyListeners("state", data: ["playing": true])
    }

    public func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        DispatchQueue.main.async {
            guard self.playing, utterance === self.current else { return }
            if self.index + 1 < self.items.count {
                self.index += 1
                self.notifyListeners("index", data: ["index": self.index])
                self.speakCurrent()
            } else {
                self.playing = false
                self.current = nil
                self.updateNowPlaying()
                self.notifyListeners("done", data: [:])
            }
        }
    }

    private func pauseNow() {
        guard playing else { return }
        playing = false
        current = nil
        synth.stopSpeaking(at: .immediate)
        updateNowPlaying()
        notifyListeners("state", data: ["playing": false])
    }

    private func resumeNow() {
        guard active, !playing, !items.isEmpty else { return }
        playing = true
        activateSession()
        speakCurrent()
    }

    private func seekNow(_ i: Int) {
        guard active, !items.isEmpty else { return }
        index = max(0, min(i, items.count - 1))
        notifyListeners("index", data: ["index": index])
        playing = true
        activateSession()
        speakCurrent()
    }

    private func stopNow() {
        let was = playing
        playing = false
        active = false
        current = nil
        synth.stopSpeaking(at: .immediate)
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        if was { notifyListeners("state", data: ["playing": false]) }
    }

    private func activateSession() {
        let s = AVAudioSession.sharedInstance()
        try? s.setCategory(.playback, mode: .spokenAudio, options: [])
        try? s.setActive(true)
    }

    private func updateNowPlaying() {
        guard active else { return }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = [
            MPMediaItemPropertyTitle: title,
            MPMediaItemPropertyArtist: subtitle,
            MPMediaItemPropertyAlbumTitle: "NORIVA",
            MPNowPlayingInfoPropertyPlaybackRate: playing ? 1.0 : 0.0,
        ]
    }

    // MARK: 전화·길 안내가 끼어들 때, 이어폰·안경 연결이 끊길 때

    @objc private func interrupted(_ n: Notification) {
        guard let raw = n.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
              let type = AVAudioSession.InterruptionType(rawValue: raw) else { return }
        DispatchQueue.main.async {
            if type == .began {
                self.resumeAfterInterruption = self.playing
                self.pauseNow()
            } else if let o = n.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt,
                      AVAudioSession.InterruptionOptions(rawValue: o).contains(.shouldResume), self.resumeAfterInterruption {
                self.resumeAfterInterruption = false
                self.resumeNow()
            }
        }
    }

    @objc private func routeChanged(_ n: Notification) {
        guard let raw = n.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
              AVAudioSession.RouteChangeReason(rawValue: raw) == .oldDeviceUnavailable else { return }
        // 이어폰·안경이 빠지면 휴대폰 스피커로 크게 나오지 않게 멈춰요
        DispatchQueue.main.async { self.pauseNow() }
    }
}
