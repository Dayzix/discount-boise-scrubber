import SwiftUI
import AppKit
import Darwin

enum Palette {
    static let base = Color(white: 0.025)
    static let deep = Color(white: 0.055)
    static let teal = Color(white: 0.085)
    static let mint = Color(white: 0.97)
    static let violet = Color(white: 0.80)
    static let pink = Color(white: 0.92)
    static let amber = Color(white: 0.72)
    static let rose = Color(white: 0.62)
    static let cyan = Color(white: 0.88)
    static let text = Color.white
    static let softText = Color.white.opacity(0.66)
    static let faintText = Color.white.opacity(0.45)
    static let panel = Color.white.opacity(0.055)
    static let panelStrong = Color.white.opacity(0.085)
    static let stroke = Color.white.opacity(0.10)
}

func money(_ value: Double, centsWhenNeeded: Bool = false) -> String {
    let formatter = NumberFormatter()
    formatter.numberStyle = .currency
    formatter.currencyCode = "USD"
    formatter.locale = Locale(identifier: "en_US")
    let hasCents = abs(value - value.rounded()) > 0.0001
    formatter.minimumFractionDigits = hasCents && centsWhenNeeded ? 2 : 0
    formatter.maximumFractionDigits = centsWhenNeeded ? 2 : (hasCents ? 2 : 0)
    return formatter.string(from: NSNumber(value: value)) ?? "$\(Int(value))"
}

struct TopSale: Codable, Identifiable {
    var lot: String
    var description: String
    var bid: Double
    var winner: String
    var id: String { lot }
}

struct ReviewItem: Codable, Identifiable {
    var lot: String
    var description: String?
    var kind: String?
    var reason: String?
    var id: String { lot }
}

struct NoBidLot: Codable, Identifiable {
    var lot: String
    var description: String?
    var id: String { lot }
}

struct SheetStats: Codable {
    var totalLots: Int?
    var sold: Int?
    var noBids: Int?
    var needsReview: Int?
    var couldntRead: Int?
    var totalBids: Double?
    var averageBid: Double?
    var topSales: [TopSale]?
    var reviewItems: [ReviewItem]?
    var noBidLots: [NoBidLot]?
}

struct ReportSummary: Codable {
    var ok: Bool?
    var mode: String?
    var validationGate: String?
    var expectedPosts: Int?
    var requestedPosts: Int?
    var discoveryShortfall: Int?
    var missingLots: [String]?
    var unexpectedLots: [String]?
    var runTimeSeconds: Double?
    var generatedAt: String?
}

struct BrainReviewAction: Codable, Identifiable {
    var lot: String
    var action: String
    var why: String?
    var id: String { lot + action }
}

struct BrainBriefing: Codable {
    var date: String
    var model: String?
    var source: String?
    var cached: Bool?
    var headline: String
    var mood: String
    var summary: String
    var insights: [String]
    var reviewActions: [BrainReviewAction]
    var nextSteps: [String]
    var stats: SheetStats?
    var report: ReportSummary?
    var generatedAt: String?
    var error: String?
}

struct BrainAnswer: Codable {
    var date: String?
    var answer: String
    var keyPoints: [String]
    var suggestedActions: [String]
    var source: String?
    var model: String?
    var error: String?
}

struct ScheduledRunStatus: Codable {
    var targetDate: String?
    var state: String?
    var attempts: Int?
    var startedAt: String?
    var finishedAt: String?
    var exitCode: Int?
    var logPath: String?
    var outputsDir: String?
    var message: String?
}

struct NightModeStatus: Codable {
    var enabled: Bool
    var loaded: Bool
    var plistExists: Bool
    var matchesCurrentApp: Bool
    var label: String
    var plistPath: String
    var logsDir: String
    var schedule: String
    var nextRunIso: String?
    var nextRunEpochMs: Double?
    var nextRunLabel: String?
    var macTimeZone: String?
    var boiseAligned: Bool?
    var latestLog: String?
    var lastRunAt: String?
    var lastScheduledRun: ScheduledRunStatus?
}

struct FacebookAuthProblem: Codable {
    var kind: String?
    var message: String?
}

struct FacebookAuthStatus: Codable {
    var signedIn: Bool
    var url: String?
    var profileDir: String?
    var problem: FacebookAuthProblem?
}

struct CloudConnectionStatus: Codable {
    var connected: Bool?
    var status: String?
    var projectId: String?
    var registrationCode: String?
    var error: String?
}

struct ChatEntry: Identifiable {
    let id = UUID()
    let question: String
    let answer: String
    let keyPoints: [String]
    let suggestedActions: [String]
    let source: String?
    let error: String?
}

final class CLIRequestTimeoutState {
    private let lock = NSLock()
    private var timedOut = false

    func markTimedOut() -> Bool {
        lock.lock()
        defer { lock.unlock() }
        if timedOut { return false }
        timedOut = true
        return true
    }

    var isTimedOut: Bool {
        lock.lock()
        defer { lock.unlock() }
        return timedOut
    }
}

final class NightlyInterruptState {
    private let lock = NSLock()
    private var stopped = false

    func markStopped() -> Bool {
        lock.lock()
        defer { lock.unlock() }
        if stopped { return false }
        stopped = true
        return true
    }

    var isStopped: Bool {
        lock.lock()
        defer { lock.unlock() }
        return stopped
    }
}

/// Shared paths for the UI and the headless Night Mode runner. When the app is
/// opened from inside the project folder (build/mac/…app), it runs the project's
/// live src/facebook source, so a git pull updates the Node logic without
/// rebuilding the UI. The bundled copy is the fallback.
enum ScrubberPaths {
    static let fileManager = FileManager.default
    static let resourcesURL: URL = Bundle.main.resourceURL ?? URL(fileURLWithPath: ".")
    static let updaterLabel = "com.discountboise.scrubber.updater"
    static let updateRepo = "Dayzix/discount-boise-scrubber"

    static let dataDir: URL = {
        let appSupport = fileManager.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return appSupport.appendingPathComponent("Discount Boise Scrubber", isDirectory: true)
    }()

    static let managedProjectURL: URL = dataDir.appendingPathComponent("project", isDirectory: true)

    private static func looksLikeProjectRoot(_ url: URL) -> Bool {
        fileManager.fileExists(atPath: url.appendingPathComponent("src/facebook/cli.js").path)
            && fileManager.fileExists(atPath: url.appendingPathComponent("package.json").path)
    }

    /// Project folder containing the app bundle (development / project-folder
    /// checkout), walking up from `build/mac/…app`.
    static let bundleProjectRootURL: URL? = {
        var cursor = Bundle.main.bundleURL.resolvingSymlinksInPath()
        for _ in 0..<7 {
            cursor = cursor.deletingLastPathComponent()
            if looksLikeProjectRoot(cursor) {
                return cursor.standardizedFileURL
            }
        }
        return nil
    }()

    static let projectRootURL: URL? = {
        var candidates: [URL] = []
        if let env = ProcessInfo.processInfo.environment["DISCOUNT_BOISE_PROJECT_ROOT"], !env.isEmpty {
            candidates.append(URL(fileURLWithPath: env))
        }
        if let bundleRoot = bundleProjectRootURL {
            candidates.append(bundleRoot)
        }
        candidates.append(URL(fileURLWithPath: fileManager.currentDirectoryPath))
        candidates.append(managedProjectURL)
        let home = fileManager.homeDirectoryForCurrentUser
        candidates.append(home.appendingPathComponent("Facebook Group Scrub"))
        candidates.append(home.appendingPathComponent("Documents/Facebook Group Scrub"))
        candidates.append(home.appendingPathComponent("Documents/Discount Boise Scanner Project/Facebook Group Scrub"))
        return candidates.first(where: looksLikeProjectRoot)?.standardizedFileURL
    }()

    /// On an installed app (e.g. dragged from the DMG to /Applications) create
    /// the writable managed project from the bundled copy and install the
    /// background updater LaunchAgent. Opening the app from a project folder
    /// uses that live project source instead and skips this.
    static func prepareManagedProjectAndUpdater() {
        guard bundleProjectRootURL == nil else { return }
        let fm = fileManager
        let bundledApp = resourcesURL.appendingPathComponent("app", isDirectory: true)
        let bundledSource = bundledApp.appendingPathComponent("src/facebook/cli.js")
        guard fm.fileExists(atPath: bundledSource.path) else { return }
        try? fm.createDirectory(at: dataDir, withIntermediateDirectories: true)
        if !looksLikeProjectRoot(managedProjectURL) {
            let staging = dataDir.appendingPathComponent(".project-installing", isDirectory: true)
            try? fm.removeItem(at: staging)
            do {
                try fm.createDirectory(at: staging, withIntermediateDirectories: true)
                for name in ["src", "node_modules"] {
                    let source = bundledApp.appendingPathComponent(name)
                    if fm.fileExists(atPath: source.path) {
                        try fm.copyItem(at: source, to: staging.appendingPathComponent(name))
                    }
                }
                for name in ["package.json", "package-lock.json"] {
                    let source = bundledApp.appendingPathComponent(name)
                    if fm.fileExists(atPath: source.path) {
                        try fm.copyItem(at: source, to: staging.appendingPathComponent(name))
                    }
                }
                if fm.fileExists(atPath: managedProjectURL.path) {
                    try fm.removeItem(at: managedProjectURL)
                }
                try fm.moveItem(at: staging, to: managedProjectURL)
            } catch {
                try? fm.removeItem(at: staging)
                return
            }
        }
        installUpdaterLaunchAgent()
    }

    private static func installUpdaterLaunchAgent() {
        let node = resourcesURL.appendingPathComponent("runtime/node")
        let script = managedProjectURL.appendingPathComponent("src/facebook/auto-update.js")
        guard fileManager.isExecutableFile(atPath: node.path),
              fileManager.fileExists(atPath: script.path) else { return }
        let logsDir = dataDir.appendingPathComponent("logs", isDirectory: true)
        try? fileManager.createDirectory(at: logsDir, withIntermediateDirectories: true)
        let agentsDir = fileManager.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/LaunchAgents", isDirectory: true)
        try? fileManager.createDirectory(at: agentsDir, withIntermediateDirectories: true)
        let plistURL = agentsDir.appendingPathComponent("\(updaterLabel).plist")
        let home = fileManager.homeDirectoryForCurrentUser.path
        let outLog = logsDir.appendingPathComponent("updater.out.log").path
        let errLog = logsDir.appendingPathComponent("updater.err.log").path
        func esc(_ value: String) -> String {
            value
                .replacingOccurrences(of: "&", with: "&amp;")
                .replacingOccurrences(of: "<", with: "&lt;")
                .replacingOccurrences(of: ">", with: "&gt;")
        }
        let plist = """
        <?xml version="1.0" encoding="UTF-8"?>
        <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
        <plist version="1.0">
        <dict>
          <key>Label</key><string>\(updaterLabel)</string>
          <key>ProgramArguments</key>
          <array>
            <string>\(esc(node.path))</string>
            <string>\(esc(script.path))</string>
          </array>
          <key>WorkingDirectory</key><string>\(esc(managedProjectURL.path))</string>
          <key>EnvironmentVariables</key>
          <dict>
            <key>DISCOUNT_BOISE_DATA_DIR</key><string>\(esc(dataDir.path))</string>
            <key>SCRUBBER_UPDATE_REPO</key><string>\(esc(updateRepo))</string>
            <key>HOME</key><string>\(esc(home))</string>
            <key>USER</key><string>\(esc(NSUserName()))</string>
            <key>PATH</key><string>/usr/bin:/bin:/usr/sbin:/sbin:/usr/local/bin</string>
            <key>LANG</key><string>en_US.UTF-8</string>
          </dict>
          <key>StartInterval</key><integer>180</integer>
          <key>RunAtLoad</key><true/>
          <key>KeepAlive</key><false/>
          <key>StandardOutPath</key><string>\(esc(outLog))</string>
          <key>StandardErrorPath</key><string>\(esc(errLog))</string>
        </dict>
        </plist>
        """
        if (try? String(contentsOf: plistURL, encoding: .utf8)) != plist {
            try? plist.write(to: plistURL, atomically: true, encoding: .utf8)
        }
        let uid = getuid()
        func launchctl(_ args: [String]) {
            let process = Process()
            process.executableURL = URL(fileURLWithPath: "/bin/launchctl")
            process.arguments = args
            process.standardOutput = FileHandle.nullDevice
            process.standardError = FileHandle.nullDevice
            try? process.run()
            process.waitUntilExit()
        }
        launchctl(["bootout", "gui/\(uid)/\(updaterLabel)"])
        launchctl(["bootstrap", "gui/\(uid)", plistURL.path])
    }

    static let nodeURL: URL = {
        let bundled = resourcesURL.appendingPathComponent("runtime/node")
        if fileManager.isExecutableFile(atPath: bundled.path) { return bundled }
        if let root = projectRootURL {
            let inBuild = root.appendingPathComponent("build/mac/Discount Boise Scrubber.app/Contents/Resources/runtime/node")
            if fileManager.isExecutableFile(atPath: inBuild.path) { return inBuild }
            let local = root.appendingPathComponent("runtime/node")
            if fileManager.isExecutableFile(atPath: local.path) { return local }
        }
        for path in ["/opt/homebrew/bin/node", "/usr/local/bin/node"] {
            if fileManager.isExecutableFile(atPath: path) { return URL(fileURLWithPath: path) }
        }
        return bundled
    }()

    static let cliURL: URL = {
        if let root = projectRootURL {
            return root.appendingPathComponent("src/facebook/cli.js")
        }
        return resourcesURL.appendingPathComponent("app/src/facebook/cli.js")
    }()

    static let browsersURL: URL = {
        let bundled = resourcesURL.appendingPathComponent("ms-playwright")
        if fileManager.fileExists(atPath: bundled.path) { return bundled }
        if let root = projectRootURL {
            let local = root.appendingPathComponent("playwright-browsers")
            if fileManager.fileExists(atPath: local.path) { return local }
            let inBuild = root.appendingPathComponent("build/mac/Discount Boise Scrubber.app/Contents/Resources/ms-playwright")
            if fileManager.fileExists(atPath: inBuild.path) { return inBuild }
        }
        return bundled
    }()

    static var runningProjectSource: Bool { projectRootURL != nil }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        NSApp.activate(ignoringOtherApps: true)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        true
    }
}

@MainActor
final class AppModel: ObservableObject {
    @Published var auctionDate: String
    @Published var allowUnvalidated = true
    @Published var isRunning = false
    @Published var currentTask = ""
    @Published var log = ""
    @Published var lastExitCode: Int32?
    private var currentRunOutput = ""
    @Published var deepSeekConfigured = false
    @Published var stats: SheetStats?
    @Published var briefing: BrainBriefing?
    @Published var isBrainLoading = false
    @Published var brainError: String?
    @Published var question = ""
    @Published var chat: [ChatEntry] = []
    @Published var isAsking = false
    @Published var elapsedSeconds = 0
    @Published var progressText = ""
    @Published var progressFraction: Double?
    @Published var nightModeEnabled = false
    @Published var nightModeStatus: NightModeStatus?
    @Published var isNightModeBusy = false
    @Published var nightModeError: String?
    @Published var facebookSignedIn: Bool?
    @Published var facebookLoginMessage: String?
    @Published var isCheckingFacebook = false
    @Published var cloudStatus: CloudConnectionStatus?
    @Published var isCheckingCloud = false
    @Published var cloudError: String?
    @Published var sourceVersionShort = "local"
    @Published var botThoughtPools: [String: [String]] = [:]
    @Published var botThoughtRotation = 0
    @Published var scheduledIsRunning = false
    @Published var scheduledLogText = ""
    @Published var scheduledProgressText = ""
    @Published var scheduledProgressFraction: Double?
    @Published var scheduledElapsedSeconds = 0
    @Published var scheduledTargetDate: String?

    private var process: Process?
    private var pipe: Pipe?
    private var timer: Timer?
    private var startedAt: Date?
    private var lastScheduledSyncCheck = Date.distantPast
    private var lastNightModePoll = Date.distantPast
    private var lastVersionCheck = Date.distantPast
    private var lastDeepSeekCheck = Date.distantPast
    private var lastThoughtFetch = Date.distantPast
    private var lastThoughtRotation = Date.distantPast
    private var isFetchingThoughts = false
    private var isSyncingReports = false
    private var lastReportSyncError: String?
    private var loginCheckCompletions: [(Bool) -> Void] = []
    private var scheduledLiveStatus: ScheduledRunStatus?
    private var scheduledStartedAt: Date?
    private var lastObservedScheduledState: String?
    private let isoFractional: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()
    private let fileManager = FileManager.default

    let nodeURL: URL
    let cliURL: URL
    let browsersURL: URL
    let dataDir: URL
    let appVersion: String

    init() {
        ScrubberPaths.prepareManagedProjectAndUpdater()
        nodeURL = ScrubberPaths.nodeURL
        cliURL = ScrubberPaths.cliURL
        browsersURL = ScrubberPaths.browsersURL
        dataDir = ScrubberPaths.dataDir
        appVersion = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "?"
        try? fileManager.createDirectory(at: dataDir, withIntermediateDirectories: true)

        auctionDate = AppModel.defaultAuctionDate()
        sourceVersionShort = AppModel.readSourceVersionShort(dataDir: dataDir)
        deepSeekConfigured = AppModel.checkDeepSeekKey()
        appendLog("Discount Boise Scrubber ready.\n")
        appendLog("Reports folder: \(reportsBase.path)\n\n")

        timer = Timer.scheduledTimer(withTimeInterval: 1.0, repeats: true) { [weak self] _ in
            Task { @MainActor in
                guard let self else { return }
                if self.isRunning, let start = self.startedAt {
                    self.elapsedSeconds = Int(Date().timeIntervalSince(start))
                }
                self.updateScheduledRunLive()
                if !self.isRunning, !self.scheduledIsRunning, Date().timeIntervalSince(self.lastScheduledSyncCheck) >= 30 {
                    self.lastScheduledSyncCheck = Date()
                    self.syncScheduledReports()
                }
                if !self.isRunning, !self.isNightModeBusy, !self.isCheckingFacebook,
                   Date().timeIntervalSince(self.lastNightModePoll) >= 60 {
                    self.lastNightModePoll = Date()
                    self.refreshNightMode(repair: false)
                }
                if Date().timeIntervalSince(self.lastVersionCheck) >= 5 {
                    self.lastVersionCheck = Date()
                    let next = AppModel.readSourceVersionShort(dataDir: self.dataDir)
                    if next != self.sourceVersionShort {
                        self.sourceVersionShort = next
                    }
                }
                if Date().timeIntervalSince(self.lastDeepSeekCheck) >= 30 {
                    self.lastDeepSeekCheck = Date()
                    let configured = AppModel.checkDeepSeekKey()
                    if configured != self.deepSeekConfigured {
                        self.deepSeekConfigured = configured
                    }
                }
                if !self.isRunning, !self.scheduledIsRunning, self.deepSeekConfigured,
                   !self.isFetchingThoughts,
                   Date().timeIntervalSince(self.lastThoughtFetch) >= 900 {
                    self.lastThoughtFetch = Date()
                    self.fetchBotThoughts()
                }
                if !self.isRunning, !self.scheduledIsRunning, !self.botThoughtPools.isEmpty,
                   Date().timeIntervalSince(self.lastThoughtRotation) >= 10 {
                    self.lastThoughtRotation = Date()
                    self.botThoughtRotation &+= 1
                }
            }
        }

        DispatchQueue.main.async { [weak self] in
            self?.updateScheduledRunLive()
            self?.syncScheduledReports()
            self?.refreshBrain(force: false)
            self?.refreshNightMode(repair: true)
            self?.checkFacebookLogin()
            self?.refreshCloudStatus()
        }
    }

    static func defaultAuctionDate() -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "America/Boise") ?? .current
        let now = Date()
        let hour = calendar.component(.hour, from: now)
        let base = hour < 5 ? (calendar.date(byAdding: .day, value: -1, to: now) ?? now) : now
        let formatter = DateFormatter()
        formatter.calendar = calendar
        formatter.timeZone = calendar.timeZone
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd"
        let logical = formatter.string(from: base)

        let fileManager = FileManager.default
        let home = fileManager.homeDirectoryForCurrentUser
        let bases = [
            home.appendingPathComponent("Downloads/Discount Boise Scrubbed", isDirectory: true),
            home.appendingPathComponent("Documents/Discount Boise Scrubbed", isDirectory: true),
        ]
        for base in bases {
            guard let entries = try? fileManager.contentsOfDirectory(at: base, includingPropertiesForKeys: nil) else { continue }
            let reportDates = entries.compactMap { url -> String? in
                let name = url.lastPathComponent
                guard name.range(of: #"^\d{4}-\d{2}-\d{2}$"#, options: .regularExpression) != nil else { return nil }
                let report = url.appendingPathComponent("facebook-nightly-\(name)-run-report.json")
                return fileManager.fileExists(atPath: report.path) ? name : nil
            }.sorted()
            if reportDates.contains(logical) {
                return logical
            }
            if let latest = reportDates.last {
                return latest
            }
        }
        return logical
    }

    private func fetchBotThoughts() {
        guard !isFetchingThoughts else { return }
        isFetchingThoughts = true
        runCLIJSON(["thoughts", "--count", "6"], timeout: 40) { [weak self] result in
            guard let self else { return }
            self.isFetchingThoughts = false
            guard case .success(let data) = result,
                  let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  (object["ok"] as? Bool) == true,
                  let raw = object["thoughts"] as? [String: Any] else {
                return
            }
            var pools: [String: [String]] = [:]
            for (key, value) in raw {
                guard let list = value as? [String] else { continue }
                let cleaned = list
                    .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
                    .filter { !$0.isEmpty }
                if !cleaned.isEmpty {
                    pools[key] = cleaned
                }
            }
            if !pools.isEmpty {
                self.botThoughtPools = pools
                self.botThoughtRotation &+= 1
            }
        }
    }

    static func readSourceVersionShort(dataDir: URL) -> String {
        let stateURL = dataDir.appendingPathComponent("updater-state.json")
        guard
            let data = try? Data(contentsOf: stateURL),
            let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
            let sha = object["lastSha"] as? String,
            !sha.isEmpty
        else {
            return "local"
        }
        return String(sha.prefix(7))
    }

    static func checkDeepSeekKey() -> Bool {
        let finder = Process()
        finder.executableURL = URL(fileURLWithPath: "/usr/bin/security")
        finder.arguments = ["find-generic-password", "-a", NSUserName(), "-s", "DiscountBoiseDeepSeek"]
        finder.standardOutput = FileHandle.nullDevice
        finder.standardError = FileHandle.nullDevice
        do {
            try finder.run()
            finder.waitUntilExit()
            return finder.terminationStatus == 0
        } catch {
            return false
        }
    }

    var reportsBase: URL {
        let home = fileManager.homeDirectoryForCurrentUser
        let downloads = home.appendingPathComponent("Downloads/Discount Boise Scrubbed", isDirectory: true)
        let documents = home.appendingPathComponent("Documents/Discount Boise Scrubbed", isDirectory: true)
        if fileManager.fileExists(atPath: downloads.path) {
            return downloads
        }
        return documents
    }

    var statusTitle: String {
        if isRunning { return "RUNNING" }
        if scheduledIsRunning { return "NIGHT RUN" }
        if isBrainLoading || isAsking { return "THINKING" }
        return "ONLINE"
    }

    var statusColor: Color {
        if isRunning || scheduledIsRunning { return Palette.mint }
        if isBrainLoading || isAsking { return Palette.violet }
        return Palette.cyan
    }

    var activityTitle: String {
        scheduledIsRunning ? "Live Activity · Night Mode" : "Live Activity"
    }

    var displayedActivityLog: String {
        if scheduledIsRunning {
            return scheduledLogText.isEmpty
                ? "Night Mode run is starting for \(scheduledTargetDate ?? "the latest auction date")…\nWaiting for discovery output…"
                : scheduledLogText
        }
        return log.isEmpty ? "Ready." : log
    }

    var missionProgressText: String {
        scheduledIsRunning ? scheduledProgressText : (progressText.isEmpty ? currentTask : progressText)
    }

    var missionProgressFraction: Double? {
        scheduledIsRunning ? scheduledProgressFraction : progressFraction
    }

    var missionElapsedSeconds: Int {
        scheduledIsRunning ? scheduledElapsedSeconds : elapsedSeconds
    }

    var totalBidLabel: String {
        guard let total = stats?.totalBids else { return "—" }
        return money(total)
    }

    var totalLotsLabel: String {
        guard let total = stats?.totalLots else { return "Waiting for a report" }
        return "of \(total) lots"
    }

    var reviewCount: Int {
        (stats?.needsReview ?? 0) + (stats?.couldntRead ?? 0)
    }

    func formattedElapsed(_ seconds: Int) -> String {
        let minutes = seconds / 60
        let remainder = seconds % 60
        return String(format: "%d:%02d", minutes, remainder)
    }

    private func appendLog(_ text: String) {
        log += text
        if log.count > 140_000 {
            log = String(log.suffix(110_000))
        }
    }

    private func environment() -> [String: String] {
        var env = ProcessInfo.processInfo.environment
        env["DISCOUNT_BOISE_DATA_DIR"] = dataDir.path
        env["PLAYWRIGHT_BROWSERS_PATH"] = browsersURL.path
        env["PATH"] = "/usr/bin:/bin:/usr/sbin:/sbin:/usr/local/bin"
        env["LANG"] = "en_US.UTF-8"
        return env
    }

    private func parseProgress(in text: String) -> (text: String, fraction: Double?)? {
        if let regex = try? NSRegularExpression(pattern: #"read (\d+)/(\d+):"#) {
            let matches = regex.matches(in: text, range: NSRange(text.startIndex..., in: text))
            if let last = matches.last,
               let readRange = Range(last.range(at: 1), in: text),
               let totalRange = Range(last.range(at: 2), in: text),
               let read = Int(text[readRange]),
               let total = Int(text[totalRange]),
               total > 0 {
                return ("Reading post \(read) of \(total)", Double(read) / Double(total))
            }
        }
        if let regex = try? NSRegularExpression(pattern: #"discovered (\d+)/(\d+) after"#) {
            let matches = regex.matches(in: text, range: NSRange(text.startIndex..., in: text))
            if let last = matches.last,
               let readRange = Range(last.range(at: 1), in: text),
               let totalRange = Range(last.range(at: 2), in: text),
               let read = Int(text[readRange]),
               let total = Int(text[totalRange]),
               total > 0 {
                return ("Discovering auction posts (\(read) found)", min(0.95, Double(read) / Double(total) * 0.35))
            }
        }
        if let regex = try? NSRegularExpression(pattern: #"scanning\.\.\. (\d+) scrolls, (\d+)/(\d+) found"#) {
            let matches = regex.matches(in: text, range: NSRange(text.startIndex..., in: text))
            if let last = matches.last,
               let scrollRange = Range(last.range(at: 1), in: text),
               let foundRange = Range(last.range(at: 2), in: text),
               let totalRange = Range(last.range(at: 3), in: text),
               let scrolls = Int(text[scrollRange]),
               let found = Int(text[foundRange]),
               let total = Int(text[totalRange]),
               total > 0 {
                return ("Scanning group feed (\(scrolls) scrolls, \(found) found)", min(0.35, Double(found) / Double(total) * 0.35))
            }
        }
        if text.contains("Auto-discovery: scanning") {
            return ("Discovering auction posts for the target date…", nil)
        }
        if text.contains("Dedicated profile") {
            return ("Reading auction posts…", nil)
        }
        return nil
    }

    private func updateProgressFromLog() {
        // Parse only this run's output. The visible log keeps history, so
        // parsing `log` would instantly show the previous run's last
        // "read X/Y" line while the new run is still discovering posts.
        if let parsed = parseProgress(in: currentRunOutput) {
            progressText = parsed.text
            progressFraction = parsed.fraction
        }
    }

    private func readLogTail(_ url: URL, maxBytes: Int = 90_000) -> String {
        guard let handle = try? FileHandle(forReadingFrom: url) else { return "" }
        defer { try? handle.close() }
        let size = (try? handle.seekToEnd()) ?? 0
        let start = size > UInt64(maxBytes) ? size - UInt64(maxBytes) : 0
        do {
            try handle.seek(toOffset: start)
            let data = try handle.readToEnd() ?? Data()
            return String(data: data, encoding: .utf8) ?? ""
        } catch {
            return ""
        }
    }

    private func writeLatestScheduledStatus(_ status: ScheduledRunStatus) {
        let dir = dataDir.appendingPathComponent("logs", isDirectory: true)
        let url = dir.appendingPathComponent("nightly-status.json")
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        do {
            try fileManager.createDirectory(at: dir, withIntermediateDirectories: true)
            try encoder.encode(status).write(to: url, options: .atomic)
        } catch {
            appendLog("Couldn't update scheduled status: \(error.localizedDescription)\n")
        }
    }

    private func updateScheduledRunLive() {
        let statusURL = dataDir.appendingPathComponent("logs", isDirectory: true).appendingPathComponent("nightly-status.json")
        guard let data = try? Data(contentsOf: statusURL),
              let live = try? JSONDecoder().decode(ScheduledRunStatus.self, from: data) else {
            if scheduledIsRunning {
                scheduledIsRunning = false
                scheduledLogText = ""
                scheduledProgressText = ""
                scheduledProgressFraction = nil
                scheduledElapsedSeconds = 0
                lastObservedScheduledState = nil
            }
            return
        }

        var effective = live
        var state = live.state ?? ""
        if state == "running" && activeRunLockOwner() == nil {
            state = "stopped"
            effective.state = "stopped"
            effective.message = effective.message ?? "Process stopped before finishing"
            scheduledIsRunning = false
        }
        scheduledLiveStatus = effective
        if var current = nightModeStatus {
            current.lastScheduledRun = effective
            nightModeStatus = current
        }
        let wasRunning = scheduledIsRunning || lastObservedScheduledState == "running"

        if state == "running" {
            scheduledIsRunning = true
            scheduledTargetDate = live.targetDate
            if let started = live.startedAt, let startDate = isoFractional.date(from: started) {
                scheduledStartedAt = startDate
                scheduledElapsedSeconds = max(0, Int(Date().timeIntervalSince(startDate)))
            }
            let logURL: URL
            if let logPath = live.logPath, !logPath.isEmpty {
                logURL = URL(fileURLWithPath: logPath)
            } else {
                logURL = dataDir.appendingPathComponent("logs", isDirectory: true)
                    .appendingPathComponent("nightly-\(live.targetDate ?? "run").log")
            }
            let tail = readLogTail(logURL)
            if tail != scheduledLogText {
                scheduledLogText = tail
            }
            if let parsed = parseProgress(in: tail) {
                scheduledProgressText = "Night Mode · \(parsed.text)"
                scheduledProgressFraction = parsed.fraction
            } else {
                scheduledProgressText = "Night Mode · running scheduled job for \(live.targetDate ?? "auction date")…"
            }
        } else {
            if wasRunning {
                scheduledIsRunning = false
                let dateLabel = live.targetDate ?? scheduledTargetDate ?? "auction"
                let stateLabel: String
                switch state {
                case "success": stateLabel = "finished cleanly"
                case "issues": stateLabel = "completed with review items"
                case "empty": stateLabel = "found no auction posts"
                case "failed": stateLabel = "failed"
                case "stopped": stateLabel = "was stopped"
                default: stateLabel = "finished"
                }
                let message = effective.message.map { " — \($0)" } ?? ""
                appendLog("\nNight Mode run for \(dateLabel) \(stateLabel) (exit \(effective.exitCode ?? -1))\(message).\n")
                if let logPath = effective.logPath, !logPath.isEmpty {
                    appendLog("Scheduled log: \(logPath)\n\n")
                }
                scheduledLogText = ""
                scheduledProgressText = ""
                scheduledProgressFraction = nil
                scheduledElapsedSeconds = 0
                lastNightModePoll = Date.distantPast
                DispatchQueue.main.async { [weak self] in
                    guard let self else { return }
                    if let target = effective.targetDate,
                       target.range(of: #"^\d{4}-\d{2}-\d{2}$"#, options: .regularExpression) != nil,
                       target > self.auctionDate {
                        self.auctionDate = target
                        self.appendLog("Auction date switched to \(target) for the completed Night Mode run.\n")
                    }
                    self.syncScheduledReports()
                    self.refreshNightMode(repair: false)
                    self.refreshBrain(force: true)
                }
            } else if !scheduledIsRunning {
                scheduledLogText = ""
                scheduledProgressText = ""
                scheduledProgressFraction = nil
                scheduledElapsedSeconds = 0
            }
        }
        lastObservedScheduledState = state
    }

    var nightModeSummary: String {
        if isNightModeBusy { return "Updating schedule…" }
        if let error = nightModeError, !error.isEmpty { return error }
        guard let status = nightModeStatus else { return "Off — enable to run every night at 11:05 PM." }
        if status.enabled {
            if status.lastScheduledRun?.state == "running" {
                return "On — scheduled run in progress for \(status.lastScheduledRun?.targetDate ?? "the latest auction")…"
            }
            let next = status.nextRunLabel ?? "Daily at 11:05 PM"
            return "On — next run: \(next)"
        }
        if status.plistExists && !status.loaded {
            return "Schedule file found but not loaded — flip off, then on."
        }
        return "Off — enable to run every night at 11:05 PM."
    }

    var nightModeTimezoneWarning: String? {
        guard nightModeEnabled, let status = nightModeStatus, status.boiseAligned == false else { return nil }
        let zone = status.macTimeZone?.isEmpty == false ? status.macTimeZone! : "local time"
        return "Mac timezone is \(zone); 11:05 PM fires in local time, while the 5-minute watchdog catches Boise 11:05 PM within ~5 minutes."
    }

    var facebookStatusTitle: String {
        if isCheckingFacebook { return "Checking Facebook…" }
        switch facebookSignedIn {
        case .some(true): return "Facebook signed in"
        case .some(false): return "Facebook login needed"
        default: return "Facebook not checked"
        }
    }

    var facebookStatusColor: Color {
        if isCheckingFacebook { return Palette.softText }
        switch facebookSignedIn {
        case .some(true): return Palette.mint
        case .some(false): return Palette.amber
        default: return Palette.softText
        }
    }

    var facebookStatusIcon: String {
        if isCheckingFacebook { return "person.crop.circle" }
        switch facebookSignedIn {
        case .some(true): return "person.crop.circle.badge.checkmark"
        case .some(false): return "exclamationmark.triangle.fill"
        default: return "person.crop.circle"
        }
    }

    var cloudConnected: Bool { cloudStatus?.connected == true }

    var cloudSummary: String {
        if isCheckingCloud { return "Checking iPhone app connection…" }
        if let error = cloudError, !error.isEmpty { return error }
        guard let status = cloudStatus else {
            return "Automatic — turning Night Mode on registers this Mac for the iPhone app."
        }
        switch status.status {
        case "active":
            return "Connected — nightly sheets upload to every approved phone automatically."
        case "pending":
            let code = status.registrationCode?.isEmpty == false ? status.registrationCode! : "…"
            return "Waiting for one-time approval (code \(code)). Approve \"Discount Boise Scrubber\" as a Mac in Admin → Devices; this refreshes automatically."
        case "revoked":
            return "This Scrubber device was revoked in Admin → Devices. Turn Night Mode off and on again to register a new one."
        case "different-project":
            return "This Mac is connected to a different Firebase project. Rebuild with the production app, then turn Night Mode off and on again."
        case "unavailable":
            return status.error?.isEmpty == false ? status.error! : "Couldn't reach the warehouse. Check the Mac's internet connection."
        default:
            return "Automatic — turning Night Mode on registers this Mac for the iPhone app."
        }
    }

    func refreshCloudStatus() {
        guard !isCheckingCloud else { return }
        isCheckingCloud = true
        cloudError = nil
        runCLIJSON(["connect", "--status"], timeout: 30) { [weak self] result in
            guard let self else { return }
            self.isCheckingCloud = false
            switch result {
            case .success(let data):
                do {
                    let status = try JSONDecoder().decode(CloudConnectionStatus.self, from: data)
                    self.cloudStatus = status
                    if status.status == "pending" {
                        // Poll quietly so the UI flips to ON after the admin
                        // approves the Scrubber device.
                        DispatchQueue.main.asyncAfter(deadline: .now() + 10) { [weak self] in
                            guard let self, self.cloudStatus?.status == "pending" else { return }
                            self.refreshCloudStatus()
                        }
                    }
                } catch {
                    self.cloudStatus = nil
                    self.cloudError = "Couldn't read the iPhone app connection status."
                }
            case .failure(let error):
                self.cloudStatus = nil
                self.cloudError = error.localizedDescription
            }
        }
    }

    /// No manual Connect click: whenever Night Mode is turned on, register or
    /// re-check this Mac's Scrubber device automatically. The operator only
    /// approves the one-time device request in Admin → Devices.
    private func autoConnectCloudIfNeeded() {
        guard !isRunning, !isBrainLoading, !scheduledIsRunning else { return }
        if cloudConnected { return }
        appendLog("> Automatic iPhone app connection: registering this Mac…\n")
        runCLI(["connect", "--no-wait"], title: "Auto-connect iPhone app")
    }

    func connectCloud() {
        guard !isRunning, !isBrainLoading, !scheduledIsRunning else { return }
        var arguments = ["connect"]
        if cloudStatus?.status == "revoked" || cloudStatus?.status == "different-project" {
            arguments.append("--reset")
        }
        runCLI(arguments, title: "Connect iPhone app")
    }

    private func finishFacebookCheck(signedIn: Bool) {
        facebookSignedIn = signedIn
        isCheckingFacebook = false
        let callbacks = loginCheckCompletions
        loginCheckCompletions = []
        callbacks.forEach { $0(signedIn) }
    }

    func checkFacebookLogin(then completion: ((Bool) -> Void)? = nil) {
        if isCheckingFacebook {
            if let completion { loginCheckCompletions.append(completion) }
            return
        }
        if isRunning {
            completion?(false)
            return
        }
        if let lockOwner = activeRunLockOwner(), lockOwner != ProcessInfo.processInfo.processIdentifier {
            completion?(facebookSignedIn == true)
            return
        }
        isCheckingFacebook = true
        runCLIJSON(["auth"], timeout: 90) { [weak self] result in
            guard let self else { return }
            switch result {
            case .success(let data):
                do {
                    let status = try JSONDecoder().decode(FacebookAuthStatus.self, from: data)
                    self.facebookLoginMessage = status.problem?.message
                    if status.signedIn {
                        self.appendLog("Facebook login check: signed in.\n")
                    } else {
                        let reason = status.problem?.message ?? "Facebook is showing a login screen."
                        self.appendLog("Facebook login check: NOT signed in. \(reason)\n")
                    }
                    let signedIn = status.signedIn
                    self.finishFacebookCheck(signedIn: signedIn)
                    completion?(signedIn)
                } catch {
                    let message = "Couldn't read Facebook login check: \(error.localizedDescription)"
                    self.facebookLoginMessage = message
                    self.appendLog("\(message)\n")
                    self.finishFacebookCheck(signedIn: false)
                    completion?(false)
                }
            case .failure(let error):
                self.facebookLoginMessage = error.localizedDescription
                self.appendLog("Facebook login check failed: \(error.localizedDescription)\n")
                self.finishFacebookCheck(signedIn: false)
                completion?(false)
            }
        }
    }

    private func activeRunLockOwner() -> Int32? {
        let lockURL = dataDir.appendingPathComponent("nightly-state", isDirectory: true).appendingPathComponent("run.lock")
        guard fileManager.fileExists(atPath: lockURL.path) else { return nil }
        guard let text = try? String(contentsOf: lockURL, encoding: .utf8),
              let pid = Int32(text.trimmingCharacters(in: .whitespacesAndNewlines)), pid > 0 else {
            try? fileManager.removeItem(at: lockURL)
            return nil
        }
        if Darwin.kill(pid, 0) == 0 || errno == EPERM {
            return pid
        }
        try? fileManager.removeItem(at: lockURL)
        return nil
    }

    private func acquireManualRunLock() -> Bool {
        if let owner = activeRunLockOwner(), owner != ProcessInfo.processInfo.processIdentifier {
            appendLog("A scheduled nightly run is already in progress (PID \(owner)). Wait for it to finish before starting another task.\n")
            return false
        }
        let lockDir = dataDir.appendingPathComponent("nightly-state", isDirectory: true)
        let lockURL = lockDir.appendingPathComponent("run.lock")
        do {
            try fileManager.createDirectory(at: lockDir, withIntermediateDirectories: true)
            try Data("\(ProcessInfo.processInfo.processIdentifier)".utf8).write(to: lockURL, options: .atomic)
            return true
        } catch {
            appendLog("Couldn't create the run lock: \(error.localizedDescription)\n")
            return false
        }
    }

    private func releaseManualRunLock() {
        let lockURL = dataDir.appendingPathComponent("nightly-state", isDirectory: true).appendingPathComponent("run.lock")
        if let text = try? String(contentsOf: lockURL, encoding: .utf8),
           text.trimmingCharacters(in: .whitespacesAndNewlines) == "\(ProcessInfo.processInfo.processIdentifier)" {
            try? fileManager.removeItem(at: lockURL)
        }
    }

    var scheduledRunSummary: (text: String, color: Color)? {
        guard let run = nightModeStatus?.lastScheduledRun, let state = run.state else { return nil }
        let date = run.targetDate ?? "latest"
        switch state {
        case "success":
            return ("Last scheduled run \(date): clean", Palette.mint)
        case "issues":
            return ("Last scheduled run \(date): completed with review items", Palette.amber)
        case "running":
            return ("Scheduled run in progress for \(date)…", Palette.cyan)
        case "empty":
            return ("Last scheduled run \(date): no auction posts found", Palette.softText)
        case "stopped":
            return ("Last scheduled run \(date): stopped", Palette.rose)
        case "failed":
            let reason = run.message ?? "failed — check the scheduled log"
            return ("Last scheduled run \(date): \(reason)", Palette.rose)
        default:
            return nil
        }
    }

    private func shouldCopyScheduledFile(from source: URL, to destination: URL) -> Bool {
        guard fileManager.fileExists(atPath: destination.path) else { return true }
        let sourceValues = try? source.resourceValues(forKeys: [.contentModificationDateKey, .fileSizeKey])
        let destinationValues = try? destination.resourceValues(forKeys: [.contentModificationDateKey, .fileSizeKey])
        guard let sourceDate = sourceValues?.contentModificationDate,
              let destinationDate = destinationValues?.contentModificationDate else {
            return true
        }
        if sourceValues?.fileSize != destinationValues?.fileSize {
            return sourceDate >= destinationDate.addingTimeInterval(-1)
        }
        return sourceDate > destinationDate.addingTimeInterval(0.5)
    }

    func syncScheduledReports() {
        guard !isSyncingReports, !isRunning, !scheduledIsRunning else { return }
        let root = dataDir.appendingPathComponent("Reports", isDirectory: true)
        guard let dateDirs = try? fileManager.contentsOfDirectory(
            at: root,
            includingPropertiesForKeys: [.isDirectoryKey]
        ) else { return }
        let destinations = dateDirs.filter { url in
            url.lastPathComponent.range(of: #"^\d{4}-\d{2}-\d{2}$"#, options: .regularExpression) != nil
        }
        guard !destinations.isEmpty else { return }

        isSyncingReports = true
        defer { isSyncingReports = false }
        let destinationBase = reportsBase
        var copied = 0
        do {
            try fileManager.createDirectory(at: destinationBase, withIntermediateDirectories: true)
        } catch {
            if lastReportSyncError != error.localizedDescription {
                lastReportSyncError = error.localizedDescription
                appendLog("Scheduled report sync couldn't access \(destinationBase.path): \(error.localizedDescription)\n")
            }
            return
        }

        for dateDir in destinations {
            let dateName = dateDir.lastPathComponent
            let destinationDir = destinationBase.appendingPathComponent(dateName, isDirectory: true)
            let files = (try? fileManager.contentsOfDirectory(at: dateDir, includingPropertiesForKeys: [.isRegularFileKey])) ?? []
            for file in files where file.lastPathComponent.hasPrefix("facebook-") {
                let destination = destinationDir.appendingPathComponent(file.lastPathComponent)
                guard shouldCopyScheduledFile(from: file, to: destination) else { continue }
                do {
                    try fileManager.createDirectory(at: destinationDir, withIntermediateDirectories: true)
                    if fileManager.fileExists(atPath: destination.path) {
                        try fileManager.removeItem(at: destination)
                    }
                    try fileManager.copyItem(at: file, to: destination)
                    copied += 1
                } catch {
                    if lastReportSyncError != error.localizedDescription {
                        lastReportSyncError = error.localizedDescription
                        appendLog("Scheduled report sync failed for \(destination.path): \(error.localizedDescription)\n")
                    }
                }
            }
        }

        if copied > 0 {
            lastReportSyncError = nil
            appendLog("Synced \(copied) scheduled report file(s) to \(destinationBase.path)\n")
            refreshBrain(force: true)
        }
    }

    private func markManualAuctionComplete(title: String, exitCode: Int32) {
        guard exitCode == 0 || exitCode == 3 else { return }
        guard let regex = try? NSRegularExpression(pattern: #"Full auction-night run for (\d{4}-\d{2}-\d{2})"#),
              let match = regex.firstMatch(in: title, range: NSRange(title.startIndex..., in: title)),
              let dateRange = Range(match.range(at: 1), in: title) else { return }
        let date = String(title[dateRange])
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let status = ScheduledRunStatus(
            targetDate: date,
            state: exitCode == 0 ? "success" : "issues",
            attempts: 1,
            startedAt: nil,
            finishedAt: formatter.string(from: Date()),
            exitCode: Int(exitCode),
            logPath: nil,
            outputsDir: nil,
            message: "Completed via the app's Run Full Auction Night button"
        )
        let dir = dataDir.appendingPathComponent("nightly-state", isDirectory: true)
        let url = dir.appendingPathComponent("\(date).json")
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        do {
            try fileManager.createDirectory(at: dir, withIntermediateDirectories: true)
            try encoder.encode(status).write(to: url, options: .atomic)
        } catch {
            appendLog("Couldn't record the completed auction date: \(error.localizedDescription)\n")
        }
    }

    private func nightModeArguments(_ modeFlag: String) -> [String] {
        let executable = Bundle.main.executablePath ?? ""
        return [
            "nightmode",
            modeFlag,
            "--executable-path", executable,
            "--data-dir", dataDir.path,
            "--browsers-path", browsersURL.path,
        ]
    }

    func refreshNightMode(repair: Bool = false) {
        guard !isNightModeBusy else { return }
        isNightModeBusy = true
        nightModeError = nil
        runCLIJSON(nightModeArguments(repair ? "--repair" : "--status"), timeout: 30) { [weak self] result in
            guard let self else { return }
            self.isNightModeBusy = false
            switch result {
            case .success(let data):
                do {
                    let status = try JSONDecoder().decode(NightModeStatus.self, from: data)
                    self.nightModeStatus = status
                    self.nightModeEnabled = status.enabled
                    if status.plistExists && !status.matchesCurrentApp && !status.enabled {
                        self.nightModeError = "Schedule points at an older app location; toggle Night Mode off and on."
                    }
                } catch {
                    self.nightModeError = "Couldn't read night-mode status: \(error.localizedDescription)"
                }
            case .failure(let error):
                self.nightModeError = error.localizedDescription
            }
        }
    }

    func setNightMode(_ enabled: Bool) {
        guard !isNightModeBusy else { return }
        if enabled && isRunning {
            nightModeError = "Wait for the current run to finish, then enable Night Mode."
            return
        }
        if let owner = activeRunLockOwner(), owner != ProcessInfo.processInfo.processIdentifier {
            nightModeError = "A scheduled nightly run is in progress. Try again when it finishes."
            return
        }
        if enabled && !Bundle.main.bundlePath.hasPrefix("/Applications/") {
            nightModeError = "Move Discount Boise Scrubber to /Applications before enabling Night Mode."
            return
        }
        if enabled && facebookSignedIn != true {
            if isCheckingFacebook {
                nightModeError = "Still checking Facebook login — try again in a moment."
            } else {
                nightModeError = "Facebook isn't signed in. Click Sign In (or the Facebook pill to recheck), then enable Night Mode."
            }
            return
        }
        isNightModeBusy = true
        nightModeError = nil
        appendLog(enabled ? "> Enabling Night Mode (daily at 11:05 PM)\n" : "> Disabling Night Mode\n")
        runCLIJSON(nightModeArguments(enabled ? "--enable" : "--disable"), timeout: 30) { [weak self] result in
            guard let self else { return }
            self.isNightModeBusy = false
            switch result {
            case .success(let data):
                do {
                    let status = try JSONDecoder().decode(NightModeStatus.self, from: data)
                    self.nightModeStatus = status
                    self.nightModeEnabled = status.enabled
                    if enabled && status.enabled {
                        let next = status.nextRunLabel ?? "daily at 11:05 PM"
                        self.appendLog("Night Mode ON. Next run: \(next). Logs: \(status.logsDir)\n\n")
                        // Turning Night Mode on is all the operator should have
                        // to do: register this Mac for the cloud feed right away
                        // (no Connect button click); approval happens once in
                        // Admin → Devices.
                        self.autoConnectCloudIfNeeded()
                        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in
                            self?.refreshNightMode(repair: false)
                        }
                    } else if !enabled && !status.enabled {
                        if self.scheduledIsRunning || self.scheduledLiveStatus?.state == "running" {
                            let stoppedAt = self.isoFractional.string(from: Date())
                            var stopped = self.scheduledLiveStatus ?? status.lastScheduledRun ?? ScheduledRunStatus(targetDate: nil, state: "stopped")
                            stopped.state = "stopped"
                            stopped.finishedAt = stoppedAt
                            stopped.message = "Stopped when Night Mode was turned off"
                            self.scheduledLiveStatus = stopped
                            self.writeLatestScheduledStatus(stopped)
                            if var current = self.nightModeStatus {
                                current.lastScheduledRun = stopped
                                self.nightModeStatus = current
                            }
                            self.scheduledIsRunning = false
                            self.scheduledLogText = ""
                            self.scheduledProgressText = ""
                            self.scheduledProgressFraction = nil
                            self.scheduledElapsedSeconds = 0
                            self.lastObservedScheduledState = "stopped"
                            self.appendLog("Night Mode OFF. The daily LaunchAgent was removed and the in-progress scheduled run was stopped.\n\n")
                        } else {
                            self.appendLog("Night Mode OFF. The daily LaunchAgent was removed.\n\n")
                        }
                    } else {
                        self.nightModeError = "Night Mode did not reach the requested state."
                    }
                } catch {
                    self.nightModeError = "Couldn't read night-mode status: \(error.localizedDescription)"
                }
            case .failure(let error):
                self.nightModeEnabled = false
                self.nightModeError = error.localizedDescription
                self.appendLog("ERROR: \(error.localizedDescription)\n\n")
            }
        }
    }

    private func runCLI(_ arguments: [String], title: String) {
        guard !isRunning && !isBrainLoading else { return }
        guard fileManager.isExecutableFile(atPath: nodeURL.path),
              fileManager.fileExists(atPath: cliURL.path) else {
            appendLog("ERROR: app runtime is incomplete. Rebuild or reinstall the app.\n")
            return
        }

        guard acquireManualRunLock() else { return }

        isRunning = true
        currentTask = title
        lastExitCode = nil
        currentRunOutput = ""
        progressText = "Starting..."
        progressFraction = nil
        startedAt = Date()
        elapsedSeconds = 0
        appendLog("> \(title)\n")

        let task = Process()
        task.executableURL = nodeURL
        task.arguments = [cliURL.path] + arguments
        task.currentDirectoryURL = dataDir
        task.environment = environment()

        let outputPipe = Pipe()
        task.standardOutput = outputPipe
        task.standardError = outputPipe

        outputPipe.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            guard !data.isEmpty, let text = String(data: data, encoding: .utf8) else { return }
            DispatchQueue.main.async {
                self?.currentRunOutput += text
                if self?.currentRunOutput.count ?? 0 > 140_000 {
                    self?.currentRunOutput = String((self?.currentRunOutput ?? "").suffix(110_000))
                }
                self?.appendLog(text)
                self?.updateProgressFromLog()
            }
        }

        task.terminationHandler = { [weak self] finished in
            DispatchQueue.main.async {
                self?.pipe?.fileHandleForReading.readabilityHandler = nil
                self?.releaseManualRunLock()
                self?.isRunning = false
                self?.process = nil
                self?.lastExitCode = finished.terminationStatus
                self?.currentTask = ""
                self?.progressText = ""
                self?.progressFraction = nil
                if title.contains("Facebook sign-in") {
                    self?.appendLog("\nSign-in browser closed. Checking Facebook login…\n\n")
                } else if finished.terminationStatus == 0 {
                    self?.appendLog("\nFinished: \(title)\n\n")
                } else if finished.terminationStatus == 4 {
                    self?.appendLog("\nNo auction posts were found for that date (exit code 4): \(title)\n\n")
                } else {
                    self?.appendLog("\nExited with code \(finished.terminationStatus): \(title)\n\n")
                }
                if title.contains("Full auction-night") {
                    self?.markManualAuctionComplete(title: title, exitCode: finished.terminationStatus)
                    self?.refreshBrain(force: true)
                    self?.refreshNightMode(repair: true)
                } else if title.contains("20-post test") {
                    self?.refreshBrain(force: true)
                    self?.refreshNightMode(repair: true)
                }
                if title.contains("Facebook sign-in") {
                    DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) { [weak self] in
                        self?.checkFacebookLogin()
                    }
                }
                if title.contains("Reset local Facebook profile") && finished.terminationStatus == 0 {
                    self?.facebookSignedIn = false
                    self?.facebookLoginMessage = "Local Facebook profile cleared."
                    self?.checkFacebookLogin()
                }
                if title.contains("iPhone app") {
                    self?.refreshCloudStatus()
                }
            }
        }

        process = task
        pipe = outputPipe
        do {
            try task.run()
        } catch {
            releaseManualRunLock()
            isRunning = false
            process = nil
            pipe = nil
            currentTask = ""
            progressText = ""
            progressFraction = nil
            appendLog("ERROR: couldn't start the task: \(error.localizedDescription)\n")
        }
    }

    private func runCLIJSON(_ arguments: [String], timeout: TimeInterval = 90, completion: @escaping (Result<Data, Error>) -> Void) {
        guard fileManager.isExecutableFile(atPath: nodeURL.path),
              fileManager.fileExists(atPath: cliURL.path) else {
            completion(.failure(NSError(domain: "Scrubber", code: 1, userInfo: [NSLocalizedDescriptionKey: "App runtime is incomplete."])))
            return
        }

        let task = Process()
        task.executableURL = nodeURL
        task.arguments = [cliURL.path] + arguments
        task.currentDirectoryURL = dataDir
        task.environment = environment()

        let outPipe = Pipe()
        let errPipe = Pipe()
        task.standardOutput = outPipe
        task.standardError = errPipe

        let timeoutState = CLIRequestTimeoutState()
        let timeoutWork = DispatchWorkItem { [weak self] in
            guard task.isRunning else { return }
            if timeoutState.markTimedOut() {
                let pid = task.processIdentifier
                let killer = Process()
                killer.executableURL = URL(fileURLWithPath: "/usr/bin/pkill")
                killer.arguments = ["-TERM", "-P", "\(pid)"]
                killer.standardOutput = FileHandle.nullDevice
                killer.standardError = FileHandle.nullDevice
                try? killer.run()
                killer.waitUntilExit()
                task.terminate()
                DispatchQueue.global().asyncAfter(deadline: .now() + 3) {
                    if task.isRunning {
                        Darwin.kill(pid, SIGKILL)
                    }
                }
                DispatchQueue.main.async {
                    self?.appendLog("Request timed out after \(Int(timeout))s; stopped it.\n")
                }
            }
        }
        DispatchQueue.global().asyncAfter(deadline: .now() + timeout, execute: timeoutWork)

        task.terminationHandler = { finished in
            timeoutWork.cancel()
            let outData = outPipe.fileHandleForReading.readDataToEndOfFile()
            let errData = errPipe.fileHandleForReading.readDataToEndOfFile()
            DispatchQueue.main.async {
                if timeoutState.isTimedOut {
                    completion(.failure(NSError(domain: "Scrubber", code: 124, userInfo: [NSLocalizedDescriptionKey: "Request timed out after \(Int(timeout)) seconds."])))
                    return
                }
                if finished.terminationStatus == 0 {
                    completion(.success(outData))
                } else {
                    let message = String(data: errData, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines)
                    let fallback = String(data: outData, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines)
                    completion(.failure(NSError(domain: "Scrubber", code: Int(finished.terminationStatus), userInfo: [NSLocalizedDescriptionKey: message?.isEmpty == false ? message! : (fallback?.isEmpty == false ? fallback! : "Request failed.")])))
                }
            }
        }

        do {
            try task.run()
        } catch {
            timeoutWork.cancel()
            completion(.failure(error))
        }
    }

    private func validDate() -> String? {
        let value = auctionDate.trimmingCharacters(in: .whitespacesAndNewlines)
        guard value.range(of: #"^\d{4}-\d{2}-\d{2}$"#, options: .regularExpression) != nil else {
            appendLog("ERROR: auction date must look like YYYY-MM-DD (for example 2026-12-27).\n")
            brainError = "Auction date must look like YYYY-MM-DD."
            return nil
        }
        return value
    }

    func refreshBrain(force: Bool = false) {
        guard !isRunning, !isBrainLoading, !isAsking else { return }
        let value = auctionDate.trimmingCharacters(in: .whitespacesAndNewlines)
        guard value.range(of: #"^\d{4}-\d{2}-\d{2}$"#, options: .regularExpression) != nil else {
            brainError = "Auction date must look like YYYY-MM-DD."
            return
        }
        isBrainLoading = true
        brainError = nil
        var arguments = ["brain", "--date", value]
        if force { arguments.append("--refresh") }
        runCLIJSON(arguments) { [weak self] result in
            guard let self else { return }
            self.isBrainLoading = false
            switch result {
            case .success(let data):
                do {
                    let decoded = try JSONDecoder().decode(BrainBriefing.self, from: data)
                    self.briefing = decoded
                    self.stats = decoded.stats
                    if let error = decoded.error, !error.isEmpty {
                        self.brainError = "DeepSeek fallback: \(error)"
                    } else {
                        self.brainError = nil
                    }
                } catch {
                    self.brainError = "Couldn't read the brain response: \(error.localizedDescription)"
                }
            case .failure(let error):
                self.brainError = error.localizedDescription
            }
        }
    }

    func askQuestion() {
        let q = question.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty, !isAsking, !isRunning else { return }
        let value = auctionDate.trimmingCharacters(in: .whitespacesAndNewlines)
        guard value.range(of: #"^\d{4}-\d{2}-\d{2}$"#, options: .regularExpression) != nil else {
            brainError = "Auction date must look like YYYY-MM-DD."
            return
        }
        question = ""
        isAsking = true
        runCLIJSON(["brain", "--date", value, "--question", q]) { [weak self] result in
            guard let self else { return }
            self.isAsking = false
            switch result {
            case .success(let data):
                do {
                    let decoded = try JSONDecoder().decode(BrainAnswer.self, from: data)
                    self.chat.append(ChatEntry(
                        question: q,
                        answer: decoded.answer,
                        keyPoints: decoded.keyPoints,
                        suggestedActions: decoded.suggestedActions,
                        source: decoded.source,
                        error: decoded.error
                    ))
                } catch {
                    self.chat.append(ChatEntry(question: q, answer: "Couldn't read the brain response: \(error.localizedDescription)", keyPoints: [], suggestedActions: [], source: "local-fallback", error: error.localizedDescription))
                }
            case .failure(let error):
                self.chat.append(ChatEntry(question: q, answer: error.localizedDescription, keyPoints: [], suggestedActions: [], source: "local-fallback", error: error.localizedDescription))
            }
        }
    }

    func signIn() {
        appendLog("Sign in yourself in the standalone Chromium window. It opens outside Playwright automation, so captcha mouse input works normally. After signing in, quit the browser with Cmd+Q (or click Stop); the app then checks your Facebook login.\n")
        runCLI(["login"], title: "Facebook sign-in")
    }

    func resetLogin() {
        runCLI(["logout"], title: "Reset local Facebook profile")
    }

    func testPosts() {
        guard let date = validDate() else { return }
        runCLI([
            "test", "--auto", "--closing", "\(date) 22:00",
            "--feed", "--scroll-step-px", "1900", "--scroll-pause-ms", "1100",
        ], title: "Read-only 20-post test for \(date)")
    }

    func fullNight() {
        guard let date = validDate() else { return }
        var arguments = [
            "nightly", "--auto", "--closing", "\(date) 22:00", "--expected-posts", "0",
            "--feed", "--max-scrolls", "500", "--scroll-step-px", "1900", "--scroll-pause-ms", "1100",
        ]
        if allowUnvalidated {
            arguments.append("--allow-unvalidated")
        }
        runCLI(arguments, title: "Full auction-night run for \(date)")
    }

    func checkResults() {
        runCLI(["check"], title: "Compare test with Facebook notes")
    }

    func stopCurrent() {
        guard let task = process, task.isRunning else { return }
        appendLog("\nStop requested...\n")
        let killer = Process()
        killer.executableURL = URL(fileURLWithPath: "/usr/bin/pkill")
        killer.arguments = ["-TERM", "-P", "\(task.processIdentifier)"]
        try? killer.run()
        killer.waitUntilExit()
        task.terminate()
    }

    func openReportsFolder() {
        let folder = reportsBase
        try? fileManager.createDirectory(at: folder, withIntermediateDirectories: true)
        NSWorkspace.shared.open(folder)
    }
}

struct AuroraBackground: View {
    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 15.0)) { context in
            let t = context.date.timeIntervalSinceReferenceDate
            GeometryReader { geo in
                ZStack {
                    LinearGradient(
                        colors: [Color(white: 0.02), Color(white: 0.045), Color(white: 0.075)],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    )
                    Circle()
                        .fill(Color(white: 0.86).opacity(0.16))
                        .frame(width: geo.size.width * 0.55, height: geo.size.width * 0.55)
                        .blur(radius: 120)
                        .offset(x: sin(t * 0.22) * 90 - geo.size.width * 0.34, y: cos(t * 0.18) * 60 - geo.size.height * 0.32)
                    Circle()
                        .fill(Color(white: 0.55).opacity(0.14))
                        .frame(width: geo.size.width * 0.48, height: geo.size.width * 0.48)
                        .blur(radius: 130)
                        .offset(x: cos(t * 0.17) * 100 + geo.size.width * 0.36, y: sin(t * 0.20) * 70 + geo.size.height * 0.20)
                    Circle()
                        .fill(Color(white: 0.94).opacity(0.07))
                        .frame(width: geo.size.width * 0.40, height: geo.size.width * 0.40)
                        .blur(radius: 110)
                        .offset(x: sin(t * 0.15) * 70 + geo.size.width * 0.10, y: cos(t * 0.21) * 90 - geo.size.height * 0.05)
                }
            }
        }
        .ignoresSafeArea()
    }
}

struct BrainOrb: View {
    let isRunning: Bool
    let isThinking: Bool

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 24.0)) { context in
            let t = context.date.timeIntervalSinceReferenceDate
            let pulse = (sin(t * (isThinking ? 3.4 : isRunning ? 2.8 : 1.2)) + 1) / 2
            let colorA = isThinking ? Palette.violet : isRunning ? Palette.mint : Palette.cyan
            let colorB = isThinking ? Palette.pink : isRunning ? Palette.cyan : Palette.violet
            ZStack {
                Circle()
                    .stroke(colorA.opacity(0.55), lineWidth: 2)
                    .frame(width: 62, height: 62)
                    .scaleEffect(0.88 + pulse * 0.22)
                    .opacity(0.85 - pulse * 0.55)
                Circle()
                    .stroke(colorB.opacity(0.30), lineWidth: 1.5)
                    .frame(width: 74, height: 74)
                    .scaleEffect(0.86 + (1 - pulse) * 0.22)
                    .opacity(0.55)
                Circle()
                    .fill(
                        LinearGradient(colors: [colorA, colorB], startPoint: .topLeading, endPoint: .bottomTrailing)
                    )
                    .frame(width: 46, height: 46)
                    .shadow(color: colorA.opacity(0.8), radius: 12 + pulse * 10)
                Image(systemName: isThinking ? "sparkles" : isRunning ? "bolt.fill" : "sparkles")
                    .font(.system(size: 18, weight: .bold))
                    .foregroundStyle(.white)
            }
            .frame(width: 82, height: 82)
        }
    }
}

struct GlassCard<Content: View>: View {
    var padding: CGFloat = 16
    @ViewBuilder var content: () -> Content

    var body: some View {
        content()
            .padding(padding)
            .background(
                RoundedRectangle(cornerRadius: 18, style: .continuous)
                    .fill(Palette.panel)
                    .overlay(
                        RoundedRectangle(cornerRadius: 18, style: .continuous)
                            .stroke(
                                LinearGradient(
                                    colors: [Color.white.opacity(0.16), Color.white.opacity(0.04)],
                                    startPoint: .topLeading,
                                    endPoint: .bottomTrailing
                                ),
                                lineWidth: 1
                            )
                    )
            )
    }
}

struct StatCard: View {
    let title: String
    let value: String
    let detail: String
    let icon: String
    let tint: Color

    var body: some View {
        HStack(spacing: 12) {
            ZStack {
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .fill(tint.opacity(0.18))
                    .frame(width: 42, height: 42)
                Image(systemName: icon)
                    .font(.system(size: 18, weight: .semibold))
                    .foregroundStyle(tint)
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(title.uppercased())
                    .font(.system(size: 10, weight: .bold, design: .rounded))
                    .tracking(1.2)
                    .foregroundStyle(Palette.faintText)
                Text(value)
                    .font(.system(size: 25, weight: .bold, design: .rounded))
                    .foregroundStyle(.white)
                    .contentTransition(.numericText())
                Text(detail)
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(Palette.softText)
                    .lineLimit(1)
            }
            Spacer(minLength: 0)
        }
        .padding(14)
        .background(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .fill(Palette.panelStrong)
                .overlay(
                    RoundedRectangle(cornerRadius: 16, style: .continuous)
                        .stroke(tint.opacity(0.26), lineWidth: 1)
                )
        )
    }
}

struct ActionTile: View {
    let title: String
    let subtitle: String
    let icon: String
    let colors: [Color]
    var textColor: Color = .white
    var isDisabled: Bool = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 10) {
                Image(systemName: icon)
                    .font(.system(size: 16, weight: .bold))
                VStack(alignment: .leading, spacing: 1) {
                    Text(title)
                        .font(.system(size: 13, weight: .bold, design: .rounded))
                        .lineLimit(1)
                    Text(subtitle)
                        .font(.system(size: 10, weight: .medium))
                        .opacity(textColor == .white ? 0.72 : 0.62)
                        .lineLimit(1)
                }
                Spacer(minLength: 0)
            }
            .foregroundStyle(textColor)
            .padding(.horizontal, 13)
            .padding(.vertical, 11)
            .background(
                RoundedRectangle(cornerRadius: 13, style: .continuous)
                    .fill(LinearGradient(colors: colors, startPoint: .topLeading, endPoint: .bottomTrailing))
            )
            .overlay(
                RoundedRectangle(cornerRadius: 13, style: .continuous)
                    .stroke(Color.white.opacity(textColor == .white ? 0.22 : 0.35), lineWidth: 1)
            )
            .shadow(color: Color.white.opacity(textColor == .white ? 0.08 : 0.16), radius: 12, y: 5)
            .opacity(isDisabled ? 0.42 : 1)
        }
        .buttonStyle(.plain)
        .disabled(isDisabled)
    }
}

struct SecondaryButton: View {
    let title: String
    let icon: String
    var role: ButtonRole? = nil
    var isDisabled: Bool = false
    let action: () -> Void

    var body: some View {
        Button(role: role, action: action) {
            Label(title, systemImage: icon)
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(role == .destructive ? Palette.rose : Color.white.opacity(0.88))
                .padding(.horizontal, 11)
                .padding(.vertical, 8)
                .background(
                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                        .fill(Color.white.opacity(0.075))
                )
                .overlay(
                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                        .stroke(Color.white.opacity(0.10), lineWidth: 1)
                )
        }
        .buttonStyle(.plain)
        .disabled(isDisabled)
        .opacity(isDisabled ? 0.42 : 1)
    }
}

struct GlassToggleStyle: ToggleStyle {
    func makeBody(configuration: Configuration) -> some View {
        Button {
            configuration.isOn.toggle()
        } label: {
            HStack(spacing: 8) {
                ZStack(alignment: configuration.isOn ? .trailing : .leading) {
                    Capsule()
                        .fill(configuration.isOn ? Palette.mint.opacity(0.75) : Color.white.opacity(0.16))
                        .frame(width: 34, height: 20)
                    Circle()
                        .fill(.white)
                        .frame(width: 16, height: 16)
                        .padding(2)
                        .shadow(color: .black.opacity(0.25), radius: 2, y: 1)
                }
                .animation(.spring(response: 0.25, dampingFraction: 0.8), value: configuration.isOn)
                configuration.label
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(Palette.softText)
            }
        }
        .buttonStyle(.plain)
    }
}

struct BrainPanel: View {
    @ObservedObject var model: AppModel

    var body: some View {
        GlassCard(padding: 0) {
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 8) {
                    Image(systemName: "sparkles")
                        .foregroundStyle(Palette.violet)
                    Text("DeepSeek Brain")
                        .font(.system(size: 15, weight: .bold, design: .rounded))
                    Spacer()
                    if model.isBrainLoading || model.isAsking {
                        HStack(spacing: 6) {
                            ProgressView().controlSize(.mini)
                            Text(model.isAsking ? "Thinking about your question…" : "Reading today's numbers…")
                                .font(.system(size: 11, weight: .medium))
                                .foregroundStyle(Palette.softText)
                        }
                    } else if let briefing = model.briefing {
                        Text(sourceLabel(briefing))
                            .font(.system(size: 10, weight: .bold, design: .rounded))
                            .tracking(0.6)
                            .foregroundStyle(Palette.violet)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 4)
                            .background(Capsule().fill(Palette.violet.opacity(0.16)))
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 14)
                .padding(.bottom, 10)

                ScrollView {
                    VStack(alignment: .leading, spacing: 14) {
                        if let error = model.brainError, !error.isEmpty {
                            HStack(alignment: .top, spacing: 8) {
                                Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(Palette.amber)
                                Text(error).font(.system(size: 11, weight: .medium)).foregroundStyle(Palette.amber)
                            }
                            .padding(10)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(RoundedRectangle(cornerRadius: 10).fill(Palette.amber.opacity(0.10)))
                        }

                        if model.isBrainLoading && model.briefing == nil {
                            brainLoadingView
                        } else if let briefing = model.briefing {
                            briefingView(briefing)
                        } else {
                            Text("No briefing loaded yet.")
                                .font(.system(size: 13))
                                .foregroundStyle(Palette.softText)
                        }

                        chatView
                        askView
                    }
                    .padding(.horizontal, 16)
                    .padding(.bottom, 16)
                }
            }
        }
    }

    private var brainLoadingView: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 10) {
                BrainOrb(isRunning: false, isThinking: true)
                VStack(alignment: .leading, spacing: 3) {
                    Text("DeepSeek is reading the report…")
                        .font(.system(size: 14, weight: .bold, design: .rounded))
                    Text("Turning today's lots, bids, and review flags into a plain-English briefing.")
                        .font(.system(size: 12))
                        .foregroundStyle(Palette.softText)
                }
            }
            ForEach(0..<3, id: \.self) { index in
                RoundedRectangle(cornerRadius: 8)
                    .fill(Color.white.opacity(0.07))
                    .frame(height: 14)
                    .frame(maxWidth: index == 2 ? 210 : .infinity, alignment: .leading)
            }
        }
    }

    private func sourceLabel(_ briefing: BrainBriefing) -> String {
        if briefing.source == "deepseek" {
            return briefing.cached == true ? "DEEPSEEK · CACHED" : "DEEPSEEK"
        }
        return "LOCAL FALLBACK"
    }

    private func moodColor(_ mood: String) -> Color {
        switch mood {
        case "good": return Palette.mint
        case "critical": return Palette.rose
        default: return Palette.amber
        }
    }

    @ViewBuilder
    private func briefingView(_ briefing: BrainBriefing) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top, spacing: 10) {
                Circle()
                    .fill(moodColor(briefing.mood))
                    .frame(width: 9, height: 9)
                    .padding(.top, 6)
                VStack(alignment: .leading, spacing: 5) {
                    Text(briefing.headline)
                        .font(.system(size: 19, weight: .bold, design: .rounded))
                        .foregroundStyle(.white)
                        .fixedSize(horizontal: false, vertical: true)
                    Text(briefing.summary)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(Color.white.opacity(0.82))
                        .fixedSize(horizontal: false, vertical: true)
                }
            }

            if !briefing.insights.isEmpty {
                VStack(alignment: .leading, spacing: 7) {
                    sectionLabel("INSIGHTS", tint: Palette.cyan)
                    ForEach(Array(briefing.insights.enumerated()), id: \.offset) { _, insight in
                        HStack(alignment: .top, spacing: 8) {
                            Image(systemName: "sparkle")
                                .font(.system(size: 9, weight: .bold))
                                .foregroundStyle(Palette.cyan)
                                .padding(.top, 3)
                            Text(insight)
                                .font(.system(size: 12))
                                .foregroundStyle(Color.white.opacity(0.86))
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                }
            }

            if !briefing.reviewActions.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    sectionLabel("REVIEW QUEUE", tint: Palette.amber)
                    ForEach(briefing.reviewActions) { item in
                        VStack(alignment: .leading, spacing: 3) {
                            HStack(spacing: 7) {
                                Text(item.lot)
                                    .font(.system(size: 11, weight: .bold, design: .rounded))
                                    .foregroundStyle(Palette.amber)
                                    .padding(.horizontal, 7)
                                    .padding(.vertical, 2)
                                    .background(Capsule().fill(Palette.amber.opacity(0.16)))
                                if let why = item.why, !why.isEmpty {
                                    Text(why)
                                        .font(.system(size: 11, weight: .medium))
                                        .foregroundStyle(Palette.softText)
                                        .lineLimit(2)
                                }
                            }
                            Text(item.action)
                                .font(.system(size: 12, weight: .medium))
                                .foregroundStyle(Color.white.opacity(0.88))
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        .padding(10)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(RoundedRectangle(cornerRadius: 11).fill(Palette.amber.opacity(0.075)))
                        .overlay(RoundedRectangle(cornerRadius: 11).stroke(Palette.amber.opacity(0.18), lineWidth: 1))
                    }
                }
            }

            if !briefing.nextSteps.isEmpty {
                VStack(alignment: .leading, spacing: 7) {
                    sectionLabel("NEXT MOVES", tint: Palette.mint)
                    ForEach(Array(briefing.nextSteps.enumerated()), id: \.offset) { index, step in
                        HStack(alignment: .top, spacing: 8) {
                            Text("\(index + 1)")
                                .font(.system(size: 10, weight: .bold, design: .rounded))
                                .foregroundStyle(Palette.base)
                                .frame(width: 18, height: 18)
                                .background(Circle().fill(Palette.mint))
                            Text(step)
                                .font(.system(size: 12, weight: .medium))
                                .foregroundStyle(Color.white.opacity(0.86))
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                }
            }
        }
    }

    private func sectionLabel(_ text: String, tint: Color) -> some View {
        Text(text)
            .font(.system(size: 10, weight: .bold, design: .rounded))
            .tracking(1.4)
            .foregroundStyle(tint.opacity(0.9))
    }

    @ViewBuilder
    private var chatView: some View {
        if !model.chat.isEmpty {
            VStack(alignment: .leading, spacing: 10) {
                sectionLabel("CONVERSATION", tint: Palette.violet)
                ForEach(Array(model.chat.suffix(5))) { entry in
                    VStack(alignment: .leading, spacing: 8) {
                        HStack {
                            Spacer()
                            Text(entry.question)
                                .font(.system(size: 12, weight: .semibold))
                                .foregroundStyle(.white)
                                .padding(.horizontal, 11)
                                .padding(.vertical, 7)
                                .background(
                                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                                        .fill(Palette.violet.opacity(0.42))
                                )
                        }
                        HStack(alignment: .top, spacing: 8) {
                            Image(systemName: "sparkles")
                                .font(.system(size: 11, weight: .bold))
                                .foregroundStyle(Palette.violet)
                                .padding(.top, 2)
                            VStack(alignment: .leading, spacing: 6) {
                                Text(entry.answer)
                                    .font(.system(size: 12, weight: .medium))
                                    .foregroundStyle(Color.white.opacity(0.90))
                                    .fixedSize(horizontal: false, vertical: true)
                                ForEach(Array(entry.keyPoints.prefix(4).enumerated()), id: \.offset) { _, point in
                                    HStack(alignment: .top, spacing: 6) {
                                        Text("•").foregroundStyle(Palette.mint)
                                        Text(point)
                                            .font(.system(size: 11))
                                            .foregroundStyle(Palette.softText)
                                            .fixedSize(horizontal: false, vertical: true)
                                    }
                                }
                                if let error = entry.error, !error.isEmpty {
                                    Text("DeepSeek fallback: \(error)")
                                        .font(.system(size: 10, weight: .medium))
                                        .foregroundStyle(Palette.amber)
                                }
                            }
                        }
                        .padding(10)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Color.white.opacity(0.055)))
                    }
                }
            }
        }
    }

    private var askView: some View {
        VStack(alignment: .leading, spacing: 8) {
            sectionLabel("ASK DEEPSEEK", tint: Palette.mint)
            HStack(spacing: 8) {
                Image(systemName: "text.bubble")
                    .foregroundStyle(Palette.faintText)
                TextField("Ask about lots, totals, reviews…", text: $model.question)
                    .textFieldStyle(.plain)
                    .font(.system(size: 12))
                    .foregroundStyle(.white)
                    .disabled(model.isAsking || model.isRunning)
                    .onSubmit { model.askQuestion() }
                Button {
                    model.askQuestion()
                } label: {
                    Image(systemName: "arrow.up.circle.fill")
                        .font(.system(size: 22))
                        .foregroundStyle(model.question.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? Palette.faintText : Palette.violet)
                }
                .buttonStyle(.plain)
                .disabled(model.isAsking || model.isRunning || model.question.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            .padding(.horizontal, 11)
            .padding(.vertical, 9)
            .background(
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .fill(Color.black.opacity(0.22))
            )
            .overlay(
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .stroke(Palette.violet.opacity(0.28), lineWidth: 1)
            )
        }
    }
}

// MARK: - Workshop design

enum WorkshopTheme {
    static let canvasTop = Color(red: 0.085, green: 0.078, blue: 0.070)
    static let canvasBottom = Color(red: 0.035, green: 0.032, blue: 0.030)
    static let stageTop = Color(red: 0.135, green: 0.120, blue: 0.102)
    static let stageBottom = Color(red: 0.070, green: 0.063, blue: 0.056)
    static let card = Color.white.opacity(0.045)
    static let cardStrong = Color.white.opacity(0.075)
    static let line = Color.white.opacity(0.085)
    static let cream = Color(red: 0.96, green: 0.93, blue: 0.88)
    static let clay = Color(red: 0.89, green: 0.57, blue: 0.42)
    static let amber = Color(red: 0.96, green: 0.78, blue: 0.43)
    static let mint = Color(red: 0.57, green: 0.86, blue: 0.73)
    static let sky = Color(red: 0.59, green: 0.78, blue: 0.96)
    static let lilac = Color(red: 0.77, green: 0.70, blue: 0.96)
    static let rose = Color(red: 0.94, green: 0.56, blue: 0.55)
    static let soft = Color(red: 0.96, green: 0.93, blue: 0.88).opacity(0.64)
    static let faint = Color(red: 0.96, green: 0.93, blue: 0.88).opacity(0.40)
}

enum WorkshopSleepStyle {
    case restful
    case sideways
    case restless
    case snorer
}

struct WorkshopBotSpec: Identifiable {
    let id: String
    let name: String
    let role: String
    let icon: String
    let color: Color
    let phase: Double
    let sleepStyle: WorkshopSleepStyle
}

enum WorkshopPhase {
    case sleeping
    case scouting
    case reading
    case counting
    case sending
    case ready

    var activeIndex: Int? {
        switch self {
        case .scouting: return 0
        case .reading: return 1
        case .counting: return 2
        case .sending: return 3
        default: return nil
        }
    }

    var isBusy: Bool { activeIndex != nil }

    var accent: Color {
        switch self {
        case .sleeping: return WorkshopTheme.lilac
        case .scouting: return WorkshopTheme.clay
        case .reading: return WorkshopTheme.sky
        case .counting: return WorkshopTheme.amber
        case .sending: return WorkshopTheme.mint
        case .ready: return WorkshopTheme.mint
        }
    }

    var title: String {
        switch self {
        case .sleeping: return "All quiet in the workshop"
        case .scouting: return "Scout is searching the group"
        case .reading: return "Reader is going through the comments"
        case .counting: return "Tally is counting bids and building the sheet"
        case .sending: return "Courier is sending the sheet to the iPhone"
        case .ready: return "The numbers are ready"
        }
    }

    var fallbackBubble: String {
        switch self {
        case .sleeping: return ""
        case .scouting: return "Finding tonight's auction lots…"
        case .reading: return "Reading every bid comment…"
        case .counting: return "Counting bids and writing the sheet…"
        case .sending: return "Delivering the sheet to the iPhone app…"
        case .ready: return "All done."
        }
    }
}

private let workshopBots: [WorkshopBotSpec] = [
    WorkshopBotSpec(id: "scout", name: "NIggy", role: "Find posts", icon: "magnifyingglass", color: WorkshopTheme.clay, phase: 0.0, sleepStyle: .restful),
    WorkshopBotSpec(id: "reader", name: "Unemployed Dave", role: "Read bids", icon: "book.closed.fill", color: WorkshopTheme.sky, phase: 1.7, sleepStyle: .sideways),
    WorkshopBotSpec(id: "tally", name: "Crashout", role: "Build sheet", icon: "sum", color: WorkshopTheme.amber, phase: 3.1, sleepStyle: .restless),
    WorkshopBotSpec(id: "courier", name: "MR FuckYoBitch", role: "Send to iPhone", icon: "paperplane.fill", color: WorkshopTheme.mint, phase: 4.4, sleepStyle: .snorer)
]

enum ControlRoomTab: String, CaseIterable, Identifiable {
    case control = "Control"
    case activity = "Activity"
    case assistant = "Assistant"

    var id: String { rawValue }
}

struct WorkshopBackground: View {
    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 10.0)) { context in
            let t = context.date.timeIntervalSinceReferenceDate
            GeometryReader { geo in
                ZStack {
                    LinearGradient(
                        colors: [WorkshopTheme.canvasTop, WorkshopTheme.canvasBottom],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    )
                    Circle()
                        .fill(WorkshopTheme.clay.opacity(0.12))
                        .frame(width: geo.size.width * 0.58, height: geo.size.width * 0.58)
                        .blur(radius: 150)
                        .offset(
                            x: sin(t * 0.07) * 60 - geo.size.width * 0.30,
                            y: cos(t * 0.06) * 40 - geo.size.height * 0.26
                        )
                    Circle()
                        .fill(WorkshopTheme.sky.opacity(0.075))
                        .frame(width: geo.size.width * 0.50, height: geo.size.width * 0.50)
                        .blur(radius: 160)
                        .offset(
                            x: cos(t * 0.06) * 70 + geo.size.width * 0.30,
                            y: sin(t * 0.07) * 50 + geo.size.height * 0.28
                        )
                    Circle()
                        .fill(WorkshopTheme.amber.opacity(0.045))
                        .frame(width: geo.size.width * 0.34, height: geo.size.width * 0.34)
                        .blur(radius: 120)
                        .offset(x: sin(t * 0.09) * 50, y: cos(t * 0.08) * 30 - geo.size.height * 0.05)
                }
            }
        }
        .ignoresSafeArea()
    }
}

struct WorkshopMascot: View {
    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 20.0)) { context in
            let t = context.date.timeIntervalSinceReferenceDate
            let blink = sin(t * 1.35) > 0.965
            ZStack {
                Capsule()
                    .fill(WorkshopTheme.cream.opacity(0.75))
                    .frame(width: 2, height: 8)
                    .offset(y: -22)
                Circle()
                    .fill(WorkshopTheme.amber)
                    .frame(width: 6, height: 6)
                    .offset(y: -28)
                    .shadow(color: WorkshopTheme.amber.opacity(0.7), radius: 4)
                RoundedRectangle(cornerRadius: 13, style: .continuous)
                    .fill(
                        LinearGradient(
                            colors: [WorkshopTheme.clay, WorkshopTheme.clay.opacity(0.74)],
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        )
                    )
                    .frame(width: 40, height: 34)
                    .overlay(
                        RoundedRectangle(cornerRadius: 13, style: .continuous)
                            .stroke(Color.white.opacity(0.20), lineWidth: 1)
                    )
                RoundedRectangle(cornerRadius: 8, style: .continuous)
                    .fill(WorkshopTheme.canvasBottom.opacity(0.88))
                    .frame(width: 28, height: 17)
                HStack(spacing: 6) {
                    Capsule()
                        .fill(WorkshopTheme.cream)
                        .frame(width: 5, height: blink ? 2 : 7)
                    Capsule()
                        .fill(WorkshopTheme.cream)
                        .frame(width: 5, height: blink ? 2 : 7)
                }
            }
            .frame(width: 44, height: 44)
        }
    }
}

struct WorkshopRobot: View {
    let spec: WorkshopBotSpec
    let time: TimeInterval
    let isActive: Bool
    let isReady: Bool
    let isSleeping: Bool

    var body: some View {
        let t = time + spec.phase
        let bob = isActive
            ? sin(t * 5.0) * 3.0 - 2.0
            : (isSleeping ? sin(t * 0.8) * 1.8 - 1.0 : (isReady ? sin(t * 2.0) * 1.6 : sin(t * 1.2) * 1.2))
        let blink = sin(t * 1.12) > 0.965
        let eyeHeight: CGFloat = isSleeping ? 2.4 : (blink ? 3 : (isActive ? 13 : 10))
        let armSwing = isActive ? sin(t * 10.0) * 17 : 0
        let pulse = isActive ? 0.65 + 0.35 * sin(t * 4.2) : 0.0
        let dark = WorkshopTheme.canvasBottom

        return ZStack {
            Ellipse()
                .fill(spec.color.opacity(0.15 + pulse * 0.14))
                .frame(width: 106, height: 26)
                .blur(radius: 12)
                .offset(y: 50)

            VStack(spacing: 0) {
                ZStack(alignment: .top) {
                    Capsule()
                        .fill(WorkshopTheme.cream.opacity(0.55))
                        .frame(width: 2, height: 10)
                    Circle()
                        .fill(spec.color)
                        .frame(width: 8, height: 8)
                        .offset(y: -6)
                        .shadow(color: spec.color.opacity(0.85), radius: isActive ? 7 : 2)
                }
                .frame(height: 14)

                ZStack {
                    Circle()
                        .fill(spec.color.opacity(0.8))
                        .frame(width: 10, height: 10)
                        .offset(x: -46)
                    Circle()
                        .fill(spec.color.opacity(0.8))
                        .frame(width: 10, height: 10)
                        .offset(x: 46)
                    RoundedRectangle(cornerRadius: 22, style: .continuous)
                        .fill(
                            LinearGradient(
                                colors: [spec.color.opacity(0.94), spec.color.opacity(0.62)],
                                startPoint: .topLeading,
                                endPoint: .bottomTrailing
                            )
                        )
                        .frame(width: 82, height: 62)
                        .overlay(
                            RoundedRectangle(cornerRadius: 22, style: .continuous)
                                .stroke(Color.white.opacity(0.18), lineWidth: 1)
                        )
                    RoundedRectangle(cornerRadius: 16, style: .continuous)
                        .fill(dark.opacity(0.88))
                        .frame(width: 60, height: 38)
                    VStack(spacing: 5) {
                        HStack(spacing: 12) {
                            Capsule().fill(spec.color).frame(width: 9, height: eyeHeight)
                            Capsule().fill(spec.color).frame(width: 9, height: eyeHeight)
                        }
                        Capsule()
                            .fill(spec.color.opacity(isSleeping ? 0.45 : (isActive || isReady ? 0.9 : 0.35)))
                            .frame(
                                width: isSleeping ? 6 : (isReady ? 14 : (isActive ? 10 : 7)),
                                height: isSleeping ? 2 : (isActive || isReady ? 3 : 2)
                            )
                    }
                }

                ZStack {
                    RoundedRectangle(cornerRadius: 16, style: .continuous)
                        .fill(
                            LinearGradient(
                                colors: [spec.color.opacity(0.74), spec.color.opacity(0.42)],
                                startPoint: .top,
                                endPoint: .bottom
                            )
                        )
                        .frame(width: 62, height: 40)
                        .overlay(
                            RoundedRectangle(cornerRadius: 16, style: .continuous)
                                .stroke(Color.white.opacity(0.14), lineWidth: 1)
                        )
                    Circle()
                        .fill(WorkshopTheme.cream.opacity(0.16))
                        .frame(width: 16, height: 16)
                        .overlay(
                            Image(systemName: spec.icon)
                                .font(.system(size: 8, weight: .bold))
                                .foregroundStyle(WorkshopTheme.cream.opacity(0.85))
                        )
                }
                .offset(y: -2)

                HStack(spacing: 44) {
                    RoundedRectangle(cornerRadius: 3)
                        .fill(spec.color.opacity(0.82))
                        .frame(width: 7, height: 22)
                        .rotationEffect(.degrees(armSwing), anchor: .top)
                    RoundedRectangle(cornerRadius: 3)
                        .fill(spec.color.opacity(0.82))
                        .frame(width: 7, height: 20)
                        .rotationEffect(.degrees(-armSwing), anchor: .top)
                }
                .offset(y: -24)
            }
            .offset(y: bob)
            .rotationEffect(.degrees(isSleeping ? sin(t * 0.65) * 1.6 : 0), anchor: .bottom)

            if isSleeping {
                Text("z")
                    .font(.system(size: 11, weight: .bold, design: .rounded))
                    .foregroundStyle(spec.color.opacity(0.75))
                    .offset(x: 37 + sin(t * 1.3) * 2, y: -40 - abs(sin(t * 1.1)) * 4)
                    .opacity(0.35 + 0.4 * (0.5 + 0.5 * sin(t * 1.4)))
                Text("z")
                    .font(.system(size: 8, weight: .bold, design: .rounded))
                    .foregroundStyle(spec.color.opacity(0.55))
                    .offset(x: 47 + sin(t * 1.4 + 0.8) * 2, y: -50 - abs(sin(t * 1.0 + 0.6)) * 4)
                    .opacity(0.25 + 0.35 * (0.5 + 0.5 * sin(t * 1.2 + 1)))
            }
        }
        .frame(width: 128, height: 122)
    }
}

struct WorkshopLaptop: View {
    let icon: String
    let color: Color
    let isActive: Bool
    let time: TimeInterval

    var body: some View {
        let t = time
        let bounce = isActive ? 1.0 + 0.05 * sin(t * 6.0) : 1.0
        return VStack(spacing: 2) {
            ZStack {
                RoundedRectangle(cornerRadius: 7, style: .continuous)
                    .fill(WorkshopTheme.canvasBottom.opacity(0.96))
                    .frame(width: 72, height: 42)
                    .overlay(
                        RoundedRectangle(cornerRadius: 7, style: .continuous)
                            .stroke(color.opacity(isActive ? 0.62 : 0.22), lineWidth: 1)
                    )
                Image(systemName: icon)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(color.opacity(isActive ? 1 : 0.55))
                    .scaleEffect(bounce)
            }
            RoundedRectangle(cornerRadius: 2)
                .fill(color.opacity(0.34))
                .frame(width: 84, height: 4)
        }
    }
}

struct WorkshopSleepingHead: View {
    let bot: WorkshopBotSpec
    let time: TimeInterval
    let style: WorkshopSleepStyle

    var body: some View {
        let t = time
        let peek = style == .sideways && sin(t * 0.85) > 0.9
        let restlessBlink = style == .restless && sin(t * 2.6) > 0.94
        let secondEyeHeight: CGFloat = peek || restlessBlink ? 5.2 : 2.4
        ZStack {
            Capsule()
                .fill(WorkshopTheme.cream.opacity(0.5))
                .frame(width: 2, height: 8)
                .offset(y: -22)
            Circle()
                .fill(bot.color)
                .frame(width: 6, height: 6)
                .offset(y: -27)
                .shadow(color: bot.color.opacity(0.7), radius: 2)
            Circle()
                .fill(bot.color.opacity(0.82))
                .frame(width: 7, height: 7)
                .offset(x: -30, y: 0)
            Circle()
                .fill(bot.color.opacity(0.82))
                .frame(width: 7, height: 7)
                .offset(x: 30, y: 0)
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .fill(
                    LinearGradient(
                        colors: [bot.color.opacity(0.94), bot.color.opacity(0.62)],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    )
                )
                .frame(width: 58, height: 42)
                .overlay(
                    RoundedRectangle(cornerRadius: 16, style: .continuous)
                        .stroke(Color.white.opacity(0.16), lineWidth: 1)
                )
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .fill(WorkshopTheme.canvasBottom.opacity(0.9))
                .frame(width: 42, height: 26)
            VStack(spacing: 4) {
                HStack(spacing: 8) {
                    Capsule().fill(bot.color).frame(width: 7, height: 2.4)
                    Capsule().fill(bot.color).frame(width: 7, height: secondEyeHeight)
                }
                Capsule()
                    .fill(bot.color.opacity(0.55))
                    .frame(width: style == .snorer ? 8 : 5, height: 2)
            }
            if style == .snorer {
                RoundedRectangle(cornerRadius: 3, style: .continuous)
                    .fill(WorkshopTheme.cream.opacity(0.8))
                    .frame(width: 43, height: 11)
                    .overlay(
                        HStack(spacing: 5) {
                            Circle().fill(WorkshopTheme.cream.opacity(0.45)).frame(width: 3, height: 3)
                            Circle().fill(WorkshopTheme.cream.opacity(0.45)).frame(width: 3, height: 3)
                        }
                    )
                    .offset(y: -2)
            }
        }
        .frame(width: 72, height: 56)
    }
}

struct WorkshopSleepingBed: View {
    let bot: WorkshopBotSpec
    let time: TimeInterval

    var body: some View {
        let t = time + bot.phase
        let style = bot.sleepStyle
        let breathSpeed: Double = style == .restless ? 4.6 : (style == .snorer ? 2.1 : 1.15)
        let breath = sin(t * breathSpeed)
        let headTilt: Double = {
            switch style {
            case .sideways: return -15 + sin(t * 0.9) * 3
            case .restless: return sin(t * 3.1) * 8
            case .snorer: return sin(t * 0.5) * 1.5
            case .restful: return sin(t * 0.45) * 1.3
            }
        }()
        let tossLift: CGFloat = style == .restless && sin(t * 2.7) > 0.55 ? -4 : 0
        let blanketLift = CGFloat(breath * (style == .restless ? 2.2 : (style == .snorer ? 1.8 : 1.3)))
        let blanketTilt: Double = style == .restless ? sin(t * 3.4) * 4.5 : (style == .snorer ? sin(t * 2.2) * 0.8 : 0)
        let blanketDrop: CGFloat = style == .restless ? 7 : 0
        let pillowTilt: Double = style == .restless ? 10 + sin(t * 2.9) * 5 : (style == .sideways ? -7 : 0)
        let snorePulse = (sin(t * 2.2) + 1) / 2
        let wood = Color(red: 0.42, green: 0.31, blue: 0.23)

        return ZStack(alignment: .bottom) {
            Ellipse()
                .fill(Color.black.opacity(0.34))
                .frame(width: 196, height: 18)
                .blur(radius: 10)
                .offset(y: 0)

            // Legs
            RoundedRectangle(cornerRadius: 3, style: .continuous)
                .fill(wood.opacity(0.9))
                .frame(width: 9, height: 16)
                .offset(x: -80, y: -2)
            RoundedRectangle(cornerRadius: 3, style: .continuous)
                .fill(wood.opacity(0.9))
                .frame(width: 9, height: 16)
                .offset(x: 80, y: -2)

            // Headboard (left) and footboard (right)
            RoundedRectangle(cornerRadius: 9, style: .continuous)
                .fill(
                    LinearGradient(
                        colors: [bot.color.opacity(0.6), bot.color.opacity(0.25)],
                        startPoint: .top,
                        endPoint: .bottom
                    )
                )
                .frame(width: 15, height: 62)
                .overlay(
                    RoundedRectangle(cornerRadius: 9, style: .continuous)
                        .stroke(Color.white.opacity(0.13), lineWidth: 1)
                )
                .overlay(alignment: .top) {
                    Circle()
                        .fill(bot.color.opacity(0.85))
                        .frame(width: 7, height: 7)
                        .offset(y: 5)
                }
                .offset(x: -86, y: -14)

            RoundedRectangle(cornerRadius: 8, style: .continuous)
                .fill(
                    LinearGradient(
                        colors: [bot.color.opacity(0.52), bot.color.opacity(0.22)],
                        startPoint: .top,
                        endPoint: .bottom
                    )
                )
                .frame(width: 13, height: 36)
                .overlay(
                    RoundedRectangle(cornerRadius: 8, style: .continuous)
                        .stroke(Color.white.opacity(0.12), lineWidth: 1)
                )
                .offset(x: 86, y: -14)

            // Side rail + mattress
            RoundedRectangle(cornerRadius: 6, style: .continuous)
                .fill(
                    LinearGradient(
                        colors: [wood, wood.opacity(0.72)],
                        startPoint: .top,
                        endPoint: .bottom
                    )
                )
                .frame(width: 180, height: 12)
                .offset(y: -14)
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .fill(
                    LinearGradient(
                        colors: [WorkshopTheme.cream.opacity(0.34), WorkshopTheme.cream.opacity(0.14)],
                        startPoint: .top,
                        endPoint: .bottom
                    )
                )
                .frame(width: 166, height: 20)
                .overlay(
                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                        .stroke(Color.white.opacity(0.10), lineWidth: 1)
                )
                .offset(y: -24)

            // Pillow
            RoundedRectangle(cornerRadius: 11, style: .continuous)
                .fill(
                    LinearGradient(
                        colors: [WorkshopTheme.cream.opacity(0.88), WorkshopTheme.cream.opacity(0.58)],
                        startPoint: .top,
                        endPoint: .bottom
                    )
                )
                .frame(width: 56, height: 24)
                .shadow(color: Color.black.opacity(0.22), radius: 4, y: 2)
                .rotationEffect(.degrees(pillowTilt))
                .offset(x: -49, y: -31)

            // Sleeping head on the pillow
            WorkshopSleepingHead(bot: bot, time: t, style: style)
                .rotationEffect(.degrees(headTilt), anchor: .bottom)
                .offset(x: -50, y: -38 + tossLift)

            // Blanket mound over the body
            BlanketShape()
                .fill(
                    LinearGradient(
                        colors: [bot.color.opacity(0.78), bot.color.opacity(0.38)],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    )
                )
                .frame(width: 126, height: 46)
                .overlay(
                    BlanketShape()
                        .stroke(Color.white.opacity(0.14), lineWidth: 1)
                )
                .overlay(alignment: .topLeading) {
                    RoundedRectangle(cornerRadius: 4, style: .continuous)
                        .fill(Color.white.opacity(0.22))
                        .frame(width: 34, height: 3)
                        .offset(x: 10, y: 8)
                }
                .overlay(alignment: .bottomTrailing) {
                    HStack(spacing: 4) {
                        Capsule().fill(Color.white.opacity(0.14)).frame(width: 12, height: 2)
                        Capsule().fill(Color.white.opacity(0.14)).frame(width: 8, height: 2)
                    }
                    .padding(.trailing, 12)
                    .padding(.bottom, 9)
                }
                .rotationEffect(.degrees(blanketTilt), anchor: .bottomLeading)
                .offset(x: 25, y: -25 - blanketLift * 0.4 + blanketDrop)

            if style == .restless {
                HStack(spacing: 5) {
                    Capsule()
                        .fill(bot.color.opacity(0.88))
                        .frame(width: 20, height: 9)
                        .rotationEffect(.degrees(sin(t * 4.2) * 22))
                    Capsule()
                        .fill(bot.color.opacity(0.88))
                        .frame(width: 20, height: 9)
                        .rotationEffect(.degrees(-sin(t * 4.2) * 22))
                }
                .offset(x: 79, y: -30 + CGFloat(sin(t * 3.8)) * 4)
                ForEach(0..<2, id: \.self) { index in
                    Capsule()
                        .fill(WorkshopTheme.cream.opacity(0.32))
                        .frame(width: 2, height: 7)
                        .rotationEffect(.degrees(Double(index == 0 ? -24 : 24)))
                        .offset(x: -24 + CGFloat(index * 36), y: -78 - abs(sin(t * 2.9 + Double(index))) * 5)
                }
            }

            if style == .snorer {
                Circle()
                    .stroke(WorkshopTheme.cream.opacity(0.34 * (1 - snorePulse)), lineWidth: 1.5)
                    .frame(width: 12 + snorePulse * 22, height: 9 + snorePulse * 15)
                    .offset(x: -2, y: -66 + snorePulse * 4)
                    .opacity(1 - snorePulse * 0.8)
                Text("z")
                    .font(.system(size: 11, weight: .bold, design: .rounded))
                    .foregroundStyle(bot.color.opacity(0.75))
                    .offset(x: 4 + sin(t * 1.2) * 2, y: -84 - abs(sin(t * 1.1)) * 4)
                    .opacity(0.3 + 0.45 * (0.5 + 0.5 * sin(t * 1.3)))
            }

            if style == .restful {
                Text("z")
                    .font(.system(size: 10, weight: .bold, design: .rounded))
                    .foregroundStyle(bot.color.opacity(0.72))
                    .offset(x: -28 + sin(t * 1.1) * 2, y: -72 - abs(sin(t * 1.2)) * 4)
                    .opacity(0.35 + 0.4 * (0.5 + 0.5 * sin(t * 1.4)))
            }

            if style == .sideways {
                RoundedRectangle(cornerRadius: 3, style: .continuous)
                    .fill(WorkshopTheme.sky.opacity(0.35 + 0.15 * sin(t * 1.8)))
                    .frame(width: 20, height: 12)
                    .blur(radius: 5)
                    .offset(x: 34, y: -40)
                RoundedRectangle(cornerRadius: 2, style: .continuous)
                    .fill(WorkshopTheme.sky.opacity(0.8))
                    .frame(width: 8, height: 12)
                    .rotationEffect(.degrees(18))
                    .offset(x: 32, y: -34)
            }
        }
        .frame(width: 204, height: 126)
    }
}

struct BlanketShape: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        path.move(to: CGPoint(x: rect.minX, y: rect.maxY))
        path.addLine(to: CGPoint(x: rect.minX, y: rect.minY + rect.height * 0.42))
        path.addQuadCurve(
            to: CGPoint(x: rect.minX + rect.width * 0.34, y: rect.minY),
            control: CGPoint(x: rect.minX + rect.width * 0.12, y: rect.minY)
        )
        path.addQuadCurve(
            to: CGPoint(x: rect.maxX - rect.width * 0.10, y: rect.minY + rect.height * 0.16),
            control: CGPoint(x: rect.minX + rect.width * 0.66, y: rect.minY)
        )
        path.addQuadCurve(
            to: CGPoint(x: rect.maxX, y: rect.minY + rect.height * 0.60),
            control: CGPoint(x: rect.maxX, y: rect.minY + rect.height * 0.28)
        )
        path.addLine(to: CGPoint(x: rect.maxX, y: rect.maxY))
        path.closeSubpath()
        return path
    }
}

struct WorkshopBotStation: View {
    let bot: WorkshopBotSpec
    let time: TimeInterval
    let isActive: Bool
    let isReady: Bool
    let isSleeping: Bool
    let bubble: String

    var body: some View {
        VStack(spacing: 0) {
            Group {
                if isSleeping {
                    dreamBubble
                } else if !bubble.isEmpty {
                    VStack(spacing: 3) {
                        Text(bubble)
                            .font(.system(size: 10.5, weight: .semibold))
                            .foregroundStyle(WorkshopTheme.cream.opacity(0.92))
                            .multilineTextAlignment(.center)
                            .lineLimit(2)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 6)
                            .background(
                                RoundedRectangle(cornerRadius: 12, style: .continuous)
                                    .fill(bot.color.opacity(0.13))
                            )
                            .overlay(
                                RoundedRectangle(cornerRadius: 12, style: .continuous)
                                    .stroke(bot.color.opacity(0.28), lineWidth: 1)
                            )
                        Circle()
                            .fill(bot.color.opacity(0.45))
                            .frame(width: 5, height: 5)
                    }
                }
            }
            .frame(height: 54, alignment: .bottom)

            if isSleeping {
                WorkshopSleepingBed(bot: bot, time: time)
                    .frame(height: 130)
            } else {
                ZStack(alignment: .bottom) {
                    if isActive {
                        Circle()
                            .fill(bot.color.opacity(0.18))
                            .frame(width: 150, height: 150)
                            .blur(radius: 26)
                            .offset(y: -12)
                    }
                    WorkshopRobot(
                        spec: bot,
                        time: time,
                        isActive: isActive,
                        isReady: isReady,
                        isSleeping: false
                    )
                    WorkshopLaptop(icon: bot.icon, color: bot.color, isActive: isActive, time: time)
                        .offset(y: -4)
                }
                .frame(height: 130)

                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .fill(
                        LinearGradient(
                            colors: [WorkshopTheme.cardStrong, WorkshopTheme.card],
                            startPoint: .top,
                            endPoint: .bottom
                        )
                    )
                    .frame(width: 172, height: 12)
                    .overlay(
                        RoundedRectangle(cornerRadius: 10, style: .continuous)
                            .stroke(WorkshopTheme.line, lineWidth: 1)
                    )
                    .padding(.top, 2)
            }

            HStack(spacing: 6) {
                Image(systemName: bot.icon)
                    .font(.system(size: 9, weight: .bold))
                    .foregroundStyle(bot.color.opacity(isActive ? 1 : 0.65))
                Text(bot.name)
                    .font(.system(size: 10.5, weight: .heavy, design: .rounded))
                    .tracking(0.7)
                    .lineLimit(1)
                    .minimumScaleFactor(0.62)
                    .foregroundStyle(WorkshopTheme.cream.opacity(isActive ? 1 : 0.72))
            }
            .padding(.top, 8)

            Text(bot.role)
                .font(.system(size: 10, weight: .medium))
                .foregroundStyle(WorkshopTheme.faint)
                .padding(.top, 1)
        }
        .frame(maxWidth: .infinity)
    }

    private var dreamBubble: some View {
        let drift = sin(time * 1.15 + bot.phase) * 2.0
        let alpha = 0.84 + 0.12 * sin(time * 1.45 + bot.phase)
        let text = bubble.isEmpty ? "Dreaming of 30% or more" : bubble
        return VStack(spacing: 3) {
            HStack(alignment: .top, spacing: 4) {
                Image(systemName: "sparkles")
                    .font(.system(size: 8, weight: .semibold))
                    .foregroundStyle(WorkshopTheme.amber)
                Text(text)
                    .font(.system(size: 9.5, weight: .semibold, design: .rounded))
                    .foregroundStyle(WorkshopTheme.cream.opacity(0.92))
                    .multilineTextAlignment(.center)
                    .lineLimit(2)
                    .minimumScaleFactor(0.68)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(.horizontal, 9)
            .padding(.vertical, 6)
            .frame(maxWidth: 186)
            .background(
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .fill(bot.color.opacity(0.11))
            )
            .overlay(
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .stroke(bot.color.opacity(0.22), lineWidth: 1)
            )
            HStack(spacing: 2) {
                Circle()
                    .fill(bot.color.opacity(0.38))
                    .frame(width: 3, height: 3)
                Circle()
                    .fill(bot.color.opacity(0.28))
                    .frame(width: 2, height: 2)
            }
        }
        .opacity(alpha)
        .offset(y: drift)
    }
}

struct WorkshopStageView: View {
    @ObservedObject var model: AppModel
    let phase: WorkshopPhase
    let celebrateAt: Date?

    private var isBusy: Bool {
        phase.isBusy || model.isRunning || model.scheduledIsRunning
    }

    var body: some View {
        TimelineView(.animation(minimumInterval: phase.isBusy ? 1.0 / 30.0 : 1.0 / 12.0)) { context in
            let t = context.date.timeIntervalSinceReferenceDate
            ZStack {
                RoundedRectangle(cornerRadius: 28, style: .continuous)
                    .fill(
                        LinearGradient(
                            colors: [WorkshopTheme.stageTop, WorkshopTheme.stageBottom],
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        )
                    )
                RoundedRectangle(cornerRadius: 28, style: .continuous)
                    .stroke(
                        LinearGradient(
                            colors: [Color.white.opacity(0.14), Color.white.opacity(0.03)],
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        ),
                        lineWidth: 1
                    )
                WorkshopStageBackdrop(time: t, working: phase.isBusy, accent: phase.accent)
                VStack(alignment: .leading, spacing: 0) {
                    stageHeader(time: t)
                    Spacer(minLength: 0)
                    HStack(alignment: .bottom, spacing: 8) {
                        ForEach(Array(workshopBots.enumerated()), id: \.element.id) { index, bot in
                            WorkshopBotStation(
                                bot: bot,
                                time: t,
                                isActive: phase.activeIndex == index,
                                isReady: phase == .ready,
                                isSleeping: phase == .sleeping,
                                bubble: bubble(for: index)
                            )
                        }
                    }
                    .padding(.horizontal, 8)
                    .padding(.bottom, 10)
                    stageFooter(time: t)
                }
                .padding(22)
                if let start = celebrateAt {
                    WorkshopConfetti(start: start, time: t)
                }
            }
        }
        .frame(minHeight: 392)
        .clipped()
    }

    private func bubble(for index: Int) -> String {
        if phase == .sleeping {
            let bot = workshopBots[index]
            if let pool = model.botThoughtPools[bot.id], !pool.isEmpty {
                return pool[(model.botThoughtRotation + index) % pool.count]
            }
            return "Dreaming of 30% or more"
        }
        guard phase.activeIndex == index else { return "" }
        let raw = model.missionProgressText.trimmingCharacters(in: .whitespacesAndNewlines)
        if !raw.isEmpty {
            if let range = raw.range(of: "Night Mode · ") {
                return String(raw[range.upperBound...])
            }
            return raw
        }
        return phase.fallbackBubble
    }

    private func stageHeader(time: TimeInterval) -> some View {
        HStack(alignment: .top, spacing: 12) {
            VStack(alignment: .leading, spacing: 5) {
                HStack(spacing: 7) {
                    Circle()
                        .fill(phase.accent)
                        .frame(width: 7, height: 7)
                        .shadow(color: phase.accent.opacity(0.8), radius: phase.isBusy ? 5 : 0)
                    Text("NIGHT WORKSHOP")
                        .font(.system(size: 9, weight: .heavy, design: .rounded))
                        .tracking(1.6)
                        .foregroundStyle(WorkshopTheme.faint)
                }
                Text(phase.title)
                    .font(.system(size: 19, weight: .bold, design: .rounded))
                    .foregroundStyle(WorkshopTheme.cream)
            }
            Spacer(minLength: 12)
            if isBusy {
                HStack(spacing: 8) {
                    ProgressView()
                        .controlSize(.mini)
                        .tint(phase.accent)
                    Text(model.formattedElapsed(model.missionElapsedSeconds))
                        .font(.system(size: 12, weight: .bold, design: .monospaced))
                        .foregroundStyle(WorkshopTheme.cream.opacity(0.9))
                    if let fraction = model.missionProgressFraction {
                        Text("\(Int(min(max(fraction, 0), 1) * 100))%")
                            .font(.system(size: 10, weight: .bold, design: .monospaced))
                            .foregroundStyle(phase.accent)
                    }
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .background(Capsule().fill(Color.black.opacity(0.24)))
                .overlay(Capsule().stroke(phase.accent.opacity(0.26), lineWidth: 1))
            } else if model.nightModeEnabled {
                Label("Night shift armed · 11:05 PM", systemImage: "moon.stars.fill")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(WorkshopTheme.lilac)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .background(Capsule().fill(WorkshopTheme.lilac.opacity(0.10)))
                    .overlay(Capsule().stroke(WorkshopTheme.lilac.opacity(0.22), lineWidth: 1))
            }
        }
    }

    private func stageFooter(time: TimeInterval) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            if isBusy {
                GeometryReader { geo in
                    let width = max(geo.size.width, 1)
                    ZStack(alignment: .leading) {
                        Capsule().fill(Color.white.opacity(0.07))
                        if let fraction = model.missionProgressFraction {
                            Capsule()
                                .fill(phase.accent)
                                .frame(width: max(10, width * min(max(fraction, 0), 1)))
                        } else {
                            Capsule()
                                .fill(phase.accent.opacity(0.75))
                                .frame(width: width * 0.26)
                                .offset(x: slidingProgressX(time: time, width: width))
                        }
                    }
                }
                .frame(height: 5)
                .clipShape(Capsule())
            }
            Text(footerLine)
                .font(.system(size: 10.5, weight: .medium))
                .foregroundStyle(WorkshopTheme.faint)
                .lineLimit(1)
        }
    }

    private func slidingProgressX(time: TimeInterval, width: CGFloat) -> CGFloat {
        let phaseValue = (time * 0.42).truncatingRemainder(dividingBy: 1)
        return -width * 0.26 + width * 1.26 * phaseValue
    }

    private var footerLine: String {
        if phase == .ready {
            if let count = model.stats?.sold, let total = model.stats?.totalLots {
                return "Ready for the iPhone · \(count) sold of \(total) lots · \(model.totalBidLabel) total bids."
            }
            return "Ready for the next shift."
        }
        if isBusy {
            return model.scheduledIsRunning
                ? "Night Mode run is live · reports sync automatically when it finishes."
                : "Working locally only · Facebook is read-only · the sheet uploads to the iPhone when finished."
        }
        return model.nightModeEnabled
            ? "The night shift starts on its own at 11:05 PM Boise time."
            : "Press Run Auction Night to wake the bots."
    }
}

struct WorkshopStageBackdrop: View {
    let time: TimeInterval
    let working: Bool
    let accent: Color

    var body: some View {
        GeometryReader { geo in
            ZStack {
                // soft overhead lamp glow
                Ellipse()
                    .fill(accent.opacity(working ? 0.13 : 0.06))
                    .frame(width: geo.size.width * 0.65, height: 140)
                    .blur(radius: 60)
                    .offset(y: -geo.size.height * 0.40)
                // dotted workshop wall
                Canvas { context, size in
                    let step: CGFloat = 26
                    var row: CGFloat = step
                    while row < size.height {
                        var column: CGFloat = step
                        while column < size.width {
                            let rect = CGRect(x: column, y: row, width: 1.4, height: 1.4)
                            context.fill(Path(ellipseIn: rect), with: .color(Color.white.opacity(0.055)))
                            column += step
                        }
                        row += step
                    }
                }
                if working {
                    ForEach(0..<5, id: \.self) { index in
                        let seed = Double(index) * 0.217 + 0.13
                        let cycle = (time * 0.055 + seed).truncatingRemainder(dividingBy: 1)
                        let x = (geo.size.width + 160) * cycle - 80
                        let y = geo.size.height * (0.26 + 0.10 * Double(index % 3)) + sin((cycle + seed) * 6.2) * 16
                        RoundedRectangle(cornerRadius: 3, style: .continuous)
                            .fill(WorkshopTheme.cream.opacity(0.10))
                            .frame(width: 20, height: 26)
                            .overlay(
                                VStack(spacing: 3) {
                                    Capsule().fill(accent.opacity(0.65)).frame(width: 10, height: 2)
                                    Capsule().fill(Color.white.opacity(0.25)).frame(width: 12, height: 2)
                                }
                            )
                            .rotationEffect(.degrees(Double(index) * 16 - 22 + sin((cycle + seed) * 6) * 9))
                            .position(x: x, y: y)
                            .opacity(sin(cycle * .pi) * 0.9)
                    }
                }
            }
        }
    }
}

struct WorkshopConfetti: View {
    let start: Date
    let time: TimeInterval

    var body: some View {
        let elapsed = Date(timeIntervalSinceReferenceDate: time).timeIntervalSince(start)
        GeometryReader { geo in
            if elapsed >= 0 && elapsed < 4 {
                ForEach(0..<34, id: \.self) { index in
                    let seed = Double(index) * 0.6180339887
                    let colors = [WorkshopTheme.clay, WorkshopTheme.amber, WorkshopTheme.mint, WorkshopTheme.sky, WorkshopTheme.lilac]
                    let delay = (seed * 4.3).truncatingRemainder(dividingBy: 1) * 0.55
                    let progress = max(0, min(1, (elapsed - delay) / 2.9))
                    let x = (seed * 7.1).truncatingRemainder(dividingBy: 1) * geo.size.width
                    let y = -18 + progress * (geo.size.height + 44)
                    let drift = sin(progress * 5.5 + seed * 11) * 26
                    RoundedRectangle(cornerRadius: 2.5, style: .continuous)
                        .fill(colors[index % colors.count].opacity(0.92))
                        .frame(width: 5 + CGFloat(index % 3) * 2, height: 8 + CGFloat(index % 2) * 4)
                        .rotationEffect(.degrees(progress * 420 + Double(index) * 29))
                        .position(x: x + drift, y: y)
                        .opacity((1 - progress) * 0.95)
                }
            }
        }
        .allowsHitTesting(false)
    }
}

struct WorkshopMetricsBar: View {
    @ObservedObject var model: AppModel

    var body: some View {
        HStack(spacing: 0) {
            metric(
                title: "Total bids",
                value: model.totalBidLabel,
                detail: model.stats?.averageBid.map { "avg \(money($0, centsWhenNeeded: true)) / sold lot" } ?? "winning bids",
                color: WorkshopTheme.clay
            )
            divider
            metric(
                title: "Sold",
                value: model.stats?.sold.map { String($0) } ?? "—",
                detail: model.totalLotsLabel,
                color: WorkshopTheme.mint
            )
            divider
            metric(
                title: "No bids",
                value: model.stats?.noBids.map { String($0) } ?? "—",
                detail: "clean unsold lots",
                color: WorkshopTheme.sky
            )
            divider
            metric(
                title: "Needs review",
                value: model.stats == nil ? "—" : "\(model.reviewCount)",
                detail: "flagged for a human",
                color: WorkshopTheme.amber
            )
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 14)
        .background(
            RoundedRectangle(cornerRadius: 20, style: .continuous)
                .fill(WorkshopTheme.card)
                .overlay(
                    RoundedRectangle(cornerRadius: 20, style: .continuous)
                        .stroke(WorkshopTheme.line, lineWidth: 1)
                )
        )
        .animation(.easeInOut(duration: 0.35), value: model.stats?.sold)
        .animation(.easeInOut(duration: 0.35), value: model.stats?.totalBids)
    }

    private var divider: some View {
        Rectangle()
            .fill(WorkshopTheme.line)
            .frame(width: 1, height: 42)
            .padding(.horizontal, 18)
    }

    private func metric(title: String, value: String, detail: String, color: Color) -> some View {
        HStack(spacing: 11) {
            Circle()
                .fill(color.opacity(0.16))
                .frame(width: 32, height: 32)
                .overlay(
                    Circle()
                        .fill(color)
                        .frame(width: 8, height: 8)
                )
            VStack(alignment: .leading, spacing: 1) {
                Text(title.uppercased())
                    .font(.system(size: 9, weight: .bold, design: .rounded))
                    .tracking(1.2)
                    .foregroundStyle(WorkshopTheme.faint)
                Text(value)
                    .font(.system(size: 22, weight: .bold, design: .rounded))
                    .foregroundStyle(WorkshopTheme.cream)
                    .contentTransition(.numericText())
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
                Text(detail)
                    .font(.system(size: 10, weight: .medium))
                    .foregroundStyle(WorkshopTheme.soft)
                    .lineLimit(1)
            }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct ContentView: View {
    @StateObject private var model = AppModel()
    @State private var showResetConfirm = false
    @State private var showControl = false
    @State private var controlTab: ControlRoomTab = .control
    @State private var celebrateAt: Date?

    var body: some View {
        ZStack {
            WorkshopBackground()

            VStack(alignment: .leading, spacing: 16) {
                header
                WorkshopStageView(model: model, phase: workshopPhase, celebrateAt: celebrateAt)
                WorkshopMetricsBar(model: model)
                actionBar
            }
            .padding(22)

            if showControl {
                controlRoomOverlay
                    .transition(.opacity)
                    .zIndex(5)
            }
        }
        .frame(minWidth: 1080, minHeight: 700)
        .preferredColorScheme(.dark)
        .animation(.easeInOut(duration: 0.22), value: showControl)
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in
            model.syncScheduledReports()
            model.refreshNightMode(repair: true)
            model.refreshBrain(force: false)
        }
        .onChange(of: model.isRunning) { wasRunning, isRunning in
            if wasRunning && !isRunning { finishNight() }
        }
        .onChange(of: model.scheduledIsRunning) { wasRunning, isRunning in
            if wasRunning && !isRunning { finishNight() }
        }
        .alert("Reset local Facebook login?", isPresented: $showResetConfirm) {
            Button("Cancel", role: .cancel) {}
            Button("Reset Profile", role: .destructive) {
                model.resetLogin()
            }
        } message: {
            Text("This clears the local Chromium profile and validation state on this Mac so you can sign in with another account. Reports already saved are kept.")
        }
    }

    private func finishNight() {
        if let code = model.lastExitCode, code == 0 || code == 3 {
            celebrateAt = Date()
        }
    }

    private var isBusy: Bool {
        model.isRunning || model.scheduledIsRunning || (previewPhase?.isBusy == true)
    }

    /// QA-only: `SCRUBBER_UI_PREVIEW=scout|reading|counting|sending|ready`
    /// freezes the workshop in that phase for screenshots. Absent in normal use.
    private var previewPhase: WorkshopPhase? {
        guard let name = ProcessInfo.processInfo.environment["SCRUBBER_UI_PREVIEW"]?.lowercased() else {
            return nil
        }
        switch name {
        case "scout": return .scouting
        case "reading": return .reading
        case "counting": return .counting
        case "sending": return .sending
        case "ready": return .ready
        case "sleeping": return .sleeping
        default: return nil
        }
    }

    private var workshopPhase: WorkshopPhase {
        if let previewPhase { return previewPhase }
        if !isBusy {
            // Nothing running: the crew curls up and dreams of clearing 30%.
            return .sleeping
        }
        let progress = model.missionProgressText.lowercased()
        let source = model.scheduledIsRunning ? model.scheduledLogText : model.log
        let tail = String(source.suffix(4000)).lowercased()
        let lastLines = tail.split(separator: "\n").suffix(14).joined(separator: "\n")
        if lastLines.contains("iphone app") || lastLines.contains("publishing ") || lastLines.contains("upload skipped") || lastLines.contains("uploaded ") {
            return .sending
        }
        if lastLines.contains("run report saved") || lastLines.contains("auction sheet") || lastLines.contains("detailed daily csv") || lastLines.contains("nightly status:") {
            return .counting
        }
        if progress.contains("discover") || progress.contains("scanning group") {
            return .scouting
        }
        if progress.contains("reading post") || progress.contains("reading") {
            return .reading
        }
        if lastLines.contains("reading") || lastLines.contains(" read ") {
            return .reading
        }
        if lastLines.contains("discover") || lastLines.contains("search") {
            return .scouting
        }
        if let fraction = model.missionProgressFraction, fraction >= 0.98 {
            return .counting
        }
        return .scouting
    }

    private func statusColor(_ title: String) -> Color {
        switch title {
        case "RUNNING", "NIGHT RUN": return WorkshopTheme.mint
        case "THINKING": return WorkshopTheme.lilac
        default: return WorkshopTheme.sky
        }
    }

    private var header: some View {
        HStack(spacing: 14) {
            WorkshopMascot()
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 10) {
                    Text("Discount Boise Scrubber")
                        .font(.system(size: 22, weight: .bold, design: .rounded))
                        .foregroundStyle(WorkshopTheme.cream)
                    Text(model.statusTitle)
                        .font(.system(size: 9, weight: .heavy, design: .rounded))
                        .tracking(1.3)
                        .foregroundStyle(statusColor(model.statusTitle))
                        .padding(.horizontal, 9)
                        .padding(.vertical, 4)
                        .background(Capsule().fill(statusColor(model.statusTitle).opacity(0.14)))
                        .overlay(Capsule().stroke(statusColor(model.statusTitle).opacity(0.32), lineWidth: 1))
                }
                Text("Night workshop · read-only on Facebook")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(WorkshopTheme.faint)
            }

            Spacer(minLength: 12)

            if model.nightModeEnabled {
                Button {
                    showControl = true
                    controlTab = .control
                } label: {
                    Image(systemName: "moon.stars.fill")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(WorkshopTheme.lilac)
                        .frame(width: 32, height: 32)
                        .background(Circle().fill(WorkshopTheme.lilac.opacity(0.12)))
                        .overlay(Circle().stroke(WorkshopTheme.lilac.opacity(0.25), lineWidth: 1))
                }
                .buttonStyle(.plain)
                .help(model.nightModeSummary)
            }
            if model.cloudConnected {
                Button {
                    showControl = true
                    controlTab = .control
                } label: {
                    Image(systemName: "iphone")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(WorkshopTheme.mint)
                        .frame(width: 32, height: 32)
                        .background(Circle().fill(WorkshopTheme.mint.opacity(0.12)))
                        .overlay(Circle().stroke(WorkshopTheme.mint.opacity(0.25), lineWidth: 1))
                }
                .buttonStyle(.plain)
                .help(model.cloudSummary)
            }

            HStack(spacing: 4) {
                Text("v\(model.appVersion)")
                Text("·")
                Text("src \(model.sourceVersionShort)")
            }
            .font(.system(size: 9.5, weight: .semibold, design: .monospaced))
            .foregroundStyle(WorkshopTheme.soft)
            .padding(.horizontal, 9)
            .padding(.vertical, 7)
            .background(Capsule().fill(Color.black.opacity(0.24)))
            .overlay(Capsule().stroke(WorkshopTheme.line, lineWidth: 1))
            .help("App UI v\(model.appVersion) · live source commit \(model.sourceVersionShort)")

            HStack(spacing: 6) {
                Image(systemName: "calendar")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(WorkshopTheme.faint)
                TextField("YYYY-MM-DD", text: $model.auctionDate)
                    .textFieldStyle(.plain)
                    .font(.system(size: 12, weight: .bold, design: .monospaced))
                    .foregroundStyle(WorkshopTheme.cream)
                    .multilineTextAlignment(.center)
                    .frame(width: 92)
                    .disabled(model.isRunning || model.isBrainLoading || model.isAsking)
                    .onSubmit { model.refreshBrain(force: false) }
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 7)
            .background(Capsule().fill(Color.black.opacity(0.24)))
            .overlay(Capsule().stroke(WorkshopTheme.line, lineWidth: 1))
            .help("Auction date")

            Button {
                showControl.toggle()
            } label: {
                Image(systemName: "slider.horizontal.3")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(WorkshopTheme.cream.opacity(0.88))
                    .frame(width: 34, height: 34)
                    .background(Circle().fill(WorkshopTheme.cardStrong))
                    .overlay(Circle().stroke(WorkshopTheme.line, lineWidth: 1))
                    .overlay(alignment: .topTrailing) {
                        if model.facebookSignedIn == false {
                            Circle()
                                .fill(WorkshopTheme.amber)
                                .frame(width: 7, height: 7)
                                .offset(x: 1, y: -1)
                        }
                    }
            }
            .buttonStyle(.plain)
            .help("Control Room · actions, night mode, iPhone sync, log and assistant")
        }
    }

    private var actionBar: some View {
        HStack(spacing: 12) {
            if model.isRunning {
                Button {
                    model.stopCurrent()
                } label: {
                    Label("Stop Run", systemImage: "stop.fill")
                        .font(.system(size: 13, weight: .bold, design: .rounded))
                        .foregroundStyle(WorkshopTheme.rose)
                        .padding(.horizontal, 18)
                        .padding(.vertical, 12)
                        .background(Capsule().fill(WorkshopTheme.rose.opacity(0.14)))
                        .overlay(Capsule().stroke(WorkshopTheme.rose.opacity(0.30), lineWidth: 1))
                }
                .buttonStyle(.plain)
                Text(model.missionProgressText.isEmpty ? "Running the night shift…" : model.missionProgressText)
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(WorkshopTheme.soft)
                    .lineLimit(1)
                Spacer(minLength: 0)
                Text(model.formattedElapsed(model.missionElapsedSeconds))
                    .font(.system(size: 13, weight: .bold, design: .monospaced))
                    .foregroundStyle(WorkshopTheme.mint)
            } else if model.scheduledIsRunning {
                Label("Night Mode shift is running", systemImage: "moon.stars.fill")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(WorkshopTheme.lilac)
                Spacer(minLength: 0)
                Button {
                    showControl = true
                    controlTab = .activity
                } label: {
                    Text("View activity")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(WorkshopTheme.cream.opacity(0.86))
                        .padding(.horizontal, 14)
                        .padding(.vertical, 9)
                        .background(Capsule().fill(WorkshopTheme.cardStrong))
                        .overlay(Capsule().stroke(WorkshopTheme.line, lineWidth: 1))
                }
                .buttonStyle(.plain)
            } else {
                Button {
                    model.fullNight()
                } label: {
                    Label("Run Auction Night", systemImage: "play.fill")
                        .font(.system(size: 13, weight: .heavy, design: .rounded))
                        .foregroundStyle(WorkshopTheme.canvasBottom)
                        .padding(.horizontal, 20)
                        .padding(.vertical, 12)
                        .background(
                            Capsule().fill(
                                LinearGradient(
                                    colors: [WorkshopTheme.cream, WorkshopTheme.cream.opacity(0.82)],
                                    startPoint: .topLeading,
                                    endPoint: .bottomTrailing
                                )
                            )
                        )
                        .shadow(color: Color.white.opacity(0.12), radius: 14, y: 6)
                }
                .buttonStyle(.plain)
                .disabled(model.isBrainLoading || model.isAsking)
                .opacity((model.isBrainLoading || model.isAsking) ? 0.45 : 1)

                Button {
                    model.testPosts()
                } label: {
                    Label("Test 20 Posts", systemImage: "checklist")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(WorkshopTheme.cream.opacity(0.86))
                        .padding(.horizontal, 15)
                        .padding(.vertical, 11)
                        .background(Capsule().fill(WorkshopTheme.cardStrong))
                        .overlay(Capsule().stroke(WorkshopTheme.line, lineWidth: 1))
                }
                .buttonStyle(.plain)
                .disabled(model.isBrainLoading || model.isAsking)
                .opacity((model.isBrainLoading || model.isAsking) ? 0.45 : 1)

                Spacer(minLength: 0)

                if let code = model.lastExitCode {
                    Text(code == 0 ? "Last night finished cleanly."
                         : code == 3 ? "Last night finished with review items."
                         : "Last run exited with code \(code).")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(code == 0 || code == 3 ? WorkshopTheme.faint : WorkshopTheme.rose)
                } else {
                    Text("Ready when you are.")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(WorkshopTheme.faint)
                }
            }
        }
    }

    private var controlRoomOverlay: some View {
        ZStack {
            Color.black.opacity(0.58)
                .ignoresSafeArea()
                .onTapGesture { showControl = false }

            VStack(spacing: 0) {
                HStack(spacing: 10) {
                    WorkshopMascot()
                        .scaleEffect(0.8)
                        .frame(width: 34, height: 34)
                    Text("Control Room")
                        .font(.system(size: 18, weight: .bold, design: .rounded))
                        .foregroundStyle(WorkshopTheme.cream)
                    Spacer(minLength: 10)
                    connectionPills
                    Button {
                        showControl = false
                    } label: {
                        Image(systemName: "xmark")
                            .font(.system(size: 11, weight: .bold))
                            .foregroundStyle(WorkshopTheme.cream.opacity(0.8))
                            .frame(width: 30, height: 30)
                            .background(Circle().fill(WorkshopTheme.cardStrong))
                            .overlay(Circle().stroke(WorkshopTheme.line, lineWidth: 1))
                    }
                    .buttonStyle(.plain)
                    .help("Close")
                }
                .padding(.horizontal, 18)
                .padding(.top, 16)
                .padding(.bottom, 12)

                Picker("", selection: $controlTab) {
                    ForEach(ControlRoomTab.allCases) { tab in
                        Text(tab.rawValue).tag(tab)
                    }
                }
                .pickerStyle(.segmented)
                .labelsHidden()
                .padding(.horizontal, 18)
                .padding(.bottom, 12)

                Divider().overlay(WorkshopTheme.line)

                ScrollView {
                    VStack(alignment: .leading, spacing: 14) {
                        switch controlTab {
                        case .control:
                            missionControl
                        case .activity:
                            activityPanel
                                .frame(height: 470)
                        case .assistant:
                            BrainPanel(model: model)
                                .frame(height: 470)
                        }
                    }
                    .padding(18)
                }
            }
            .frame(width: 860, height: 640)
            .background(
                RoundedRectangle(cornerRadius: 24, style: .continuous)
                    .fill(Color(red: 0.085, green: 0.078, blue: 0.070))
                    .overlay(
                        RoundedRectangle(cornerRadius: 24, style: .continuous)
                            .stroke(WorkshopTheme.line, lineWidth: 1)
                    )
            )
            .shadow(color: .black.opacity(0.55), radius: 40, y: 20)
        }
    }

    private var connectionPills: some View {
        HStack(spacing: 8) {
            Label(
                model.deepSeekConfigured ? "DeepSeek ready" : "DeepSeek missing",
                systemImage: model.deepSeekConfigured ? "sparkles" : "exclamationmark.triangle.fill"
            )
            .font(.system(size: 10, weight: .semibold))
            .foregroundStyle(model.deepSeekConfigured ? WorkshopTheme.lilac : WorkshopTheme.amber)
            .padding(.horizontal, 9)
            .padding(.vertical, 5)
            .background(Capsule().fill(Color.white.opacity(0.06)))

            Button {
                model.checkFacebookLogin()
            } label: {
                Label(model.facebookStatusTitle, systemImage: model.facebookStatusIcon)
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(model.facebookStatusColor)
                    .padding(.horizontal, 9)
                    .padding(.vertical, 5)
                    .background(Capsule().fill(Color.white.opacity(0.06)))
            }
            .buttonStyle(.plain)
            .disabled(model.isCheckingFacebook || model.isRunning)
            .help(model.facebookLoginMessage ?? "Recheck whether the Facebook profile is signed in")
        }
    }

    private var missionControl: some View {
        GlassCard(padding: 14) {
            VStack(alignment: .leading, spacing: 11) {
                HStack {
                    Label("Mission Control", systemImage: "slider.horizontal.3")
                        .font(.system(size: 15, weight: .bold, design: .rounded))
                        .foregroundStyle(.white)
                    Spacer()
                    if model.isRunning || model.scheduledIsRunning {
                        HStack(spacing: 6) {
                            if model.scheduledIsRunning {
                                Image(systemName: "moon.stars.fill")
                                    .font(.system(size: 10, weight: .bold))
                                    .foregroundStyle(Palette.mint)
                            }
                            ProgressView().controlSize(.mini)
                            Text("\(model.formattedElapsed(model.missionElapsedSeconds))")
                                .font(.system(size: 11, weight: .bold, design: .monospaced))
                                .foregroundStyle(Palette.mint)
                        }
                    }
                }

                HStack(spacing: 10) {
                    ActionTile(
                        title: "Test 20 Posts",
                        subtitle: "Auto-discover · read-only check",
                        icon: "checklist",
                        colors: [Color(white: 0.24), Color(white: 0.10)],
                        isDisabled: model.isRunning || model.isBrainLoading || model.scheduledIsRunning
                    ) { model.testPosts() }

                    ActionTile(
                        title: "Run Full Auction Night",
                        subtitle: "All lots · sheet + report",
                        icon: "moon.stars.fill",
                        colors: [Color(white: 0.98), Color(white: 0.80)],
                        textColor: .black,
                        isDisabled: model.isRunning || model.isBrainLoading || model.scheduledIsRunning
                    ) { model.fullNight() }
                }

                HStack(spacing: 8) {
                    SecondaryButton(title: "Sign In", icon: "person.crop.circle.badge.checkmark", isDisabled: model.isRunning || model.isBrainLoading || model.scheduledIsRunning) {
                        model.signIn()
                    }
                    SecondaryButton(title: "Compare", icon: "checkmark.seal", isDisabled: model.isRunning || model.isBrainLoading) {
                        model.checkResults()
                    }
                    SecondaryButton(title: "Reports", icon: "folder", isDisabled: false) {
                        model.openReportsFolder()
                    }
                    SecondaryButton(title: "Reset Login", icon: "arrow.triangle.2.circlepath", role: .destructive, isDisabled: model.isRunning || model.isBrainLoading || model.scheduledIsRunning) {
                        showResetConfirm = true
                    }
                    Spacer(minLength: 0)
                }

                Toggle("Allow full run without validation gate", isOn: $model.allowUnvalidated)
                    .toggleStyle(GlassToggleStyle())
                    .disabled(model.isRunning)

                Divider().overlay(Color.white.opacity(0.08))

                HStack(alignment: .top, spacing: 10) {
                    Image(systemName: model.nightModeEnabled ? "moon.stars.fill" : "moon.stars")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(model.nightModeEnabled ? Palette.mint : Palette.faintText)
                        .frame(width: 22, height: 22)
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(spacing: 8) {
                            Toggle("Night Mode · daily at 11:05 PM", isOn: Binding(
                                get: { model.nightModeEnabled },
                                set: { newValue in model.setNightMode(newValue) }
                            ))
                            .toggleStyle(GlassToggleStyle())
                            .disabled(model.isNightModeBusy || model.isRunning || model.isCheckingFacebook)
                            Spacer(minLength: 4)
                            if model.isNightModeBusy {
                                ProgressView().controlSize(.mini)
                            } else {
                                Text(model.nightModeEnabled ? "ON" : "OFF")
                                    .font(.system(size: 9, weight: .heavy, design: .rounded))
                                    .tracking(1.0)
                                    .foregroundStyle(model.nightModeEnabled ? Palette.mint : Palette.faintText)
                                    .padding(.horizontal, 7)
                                    .padding(.vertical, 3)
                                    .background(Capsule().fill(model.nightModeEnabled ? Palette.mint.opacity(0.14) : Color.white.opacity(0.06)))
                            }
                        }
                        Text(model.nightModeSummary)
                            .font(.system(size: 10.5, weight: .medium))
                            .foregroundStyle((model.nightModeError?.isEmpty == false) ? Palette.rose : Palette.softText)
                            .fixedSize(horizontal: false, vertical: true)
                        if let warning = model.nightModeTimezoneWarning {
                            Text(warning)
                                .font(.system(size: 10, weight: .medium))
                                .foregroundStyle(Palette.amber)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        if let lastRun = model.scheduledRunSummary {
                            Text(lastRun.text)
                                .font(.system(size: 10, weight: .semibold))
                                .foregroundStyle(lastRun.color)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        Text("A macOS LaunchAgent runs it at 11:05 PM even when this app is closed; scheduled reports sync to your reports folder.")
                            .font(.system(size: 9.5, weight: .medium))
                            .foregroundStyle(Palette.faintText)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }

                Divider().overlay(Color.white.opacity(0.08))

                HStack(alignment: .top, spacing: 10) {
                    Image(systemName: "iphone")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(model.cloudConnected ? Palette.mint : Palette.faintText)
                        .frame(width: 22, height: 22)
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(spacing: 8) {
                            Text("iPhone app · bids sync")
                                .font(.system(size: 12, weight: .semibold))
                                .foregroundStyle(.white)
                            Spacer(minLength: 4)
                            if model.isCheckingCloud {
                                ProgressView().controlSize(.mini)
                            } else {
                                Text(model.cloudConnected ? "ON" : "OFF")
                                    .font(.system(size: 9, weight: .heavy, design: .rounded))
                                    .tracking(1.0)
                                    .foregroundStyle(model.cloudConnected ? Palette.mint : Palette.faintText)
                                    .padding(.horizontal, 7)
                                    .padding(.vertical, 3)
                                    .background(Capsule().fill(model.cloudConnected ? Palette.mint.opacity(0.14) : Color.white.opacity(0.06)))
                            }
                        }
                        Text(model.cloudSummary)
                            .font(.system(size: 10.5, weight: .medium))
                            .foregroundStyle((model.cloudError?.isEmpty == false) ? Palette.rose : Palette.softText)
                            .fixedSize(horizontal: false, vertical: true)
                        HStack(spacing: 8) {
                            SecondaryButton(
                                title: "Recheck",
                                icon: "arrow.clockwise",
                                isDisabled: model.isRunning || model.isBrainLoading || model.isCheckingCloud
                            ) {
                                model.refreshCloudStatus()
                            }
                            Spacer(minLength: 0)
                        }
                        Text("No sync button needed: turning Night Mode on registers this Mac automatically. Approve “Discount Boise Scrubber” once in Admin → Devices, then every night uploads for every approved phone anywhere. The phone app reads the shared cloud; it does not need to be on the warehouse network.")
                            .font(.system(size: 9.5, weight: .medium))
                            .foregroundStyle(Palette.faintText)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }

                if model.isRunning || model.scheduledIsRunning {
                    VStack(alignment: .leading, spacing: 5) {
                        HStack {
                            Text(model.missionProgressText)
                                .font(.system(size: 11, weight: .semibold))
                                .foregroundStyle(model.scheduledIsRunning ? Palette.mint : Palette.softText)
                                .lineLimit(1)
                            Spacer()
                            if let fraction = model.missionProgressFraction {
                                Text("\(Int(fraction * 100))%")
                                    .font(.system(size: 11, weight: .bold, design: .monospaced))
                                    .foregroundStyle(Palette.mint)
                            } else if model.scheduledIsRunning {
                                Text("LIVE")
                                    .font(.system(size: 9, weight: .heavy, design: .rounded))
                                    .tracking(1.0)
                                    .foregroundStyle(Palette.mint)
                            }
                        }
                        ProgressView(value: model.missionProgressFraction ?? 0)
                            .progressViewStyle(.linear)
                            .tint(Palette.mint)
                        if model.scheduledIsRunning {
                            Text("Scheduled run is live below · turn Night Mode off to cancel")
                                .font(.system(size: 9.5, weight: .medium))
                                .foregroundStyle(Palette.faintText)
                        }
                    }
                    .padding(.top, 2)
                }
            }
        }
    }

    private var activityPanel: some View {
        GlassCard(padding: 0) {
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 8) {
                    Circle()
                        .fill((model.isRunning || model.scheduledIsRunning) ? Palette.mint : Palette.faintText)
                        .frame(width: 7, height: 7)
                    if model.scheduledIsRunning {
                        Image(systemName: "moon.stars.fill")
                            .font(.system(size: 11, weight: .bold))
                            .foregroundStyle(Palette.mint)
                    }
                    Text(model.activityTitle)
                        .font(.system(size: 13, weight: .bold, design: .rounded))
                        .foregroundStyle(.white)
                    Spacer()
                    if model.scheduledIsRunning {
                        HStack(spacing: 5) {
                            ProgressView().controlSize(.mini)
                            Text("SCHEDULED · \(model.formattedElapsed(model.scheduledElapsedSeconds))")
                                .font(.system(size: 9, weight: .heavy, design: .rounded))
                                .tracking(0.7)
                                .foregroundStyle(Palette.mint)
                                .padding(.horizontal, 8)
                                .padding(.vertical, 4)
                                .background(Capsule().fill(Palette.mint.opacity(0.14)))
                        }
                    } else if model.isRunning {
                        Button {
                            model.stopCurrent()
                        } label: {
                            Label("Stop", systemImage: "stop.fill")
                                .font(.system(size: 10, weight: .bold))
                                .foregroundStyle(Palette.rose)
                                .padding(.horizontal, 8)
                                .padding(.vertical, 4)
                                .background(Capsule().fill(Palette.rose.opacity(0.15)))
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 14)
                .padding(.top, 12)
                .padding(.bottom, 8)

                ScrollViewReader { proxy in
                    ScrollView {
                        Text(model.displayedActivityLog)
                            .font(.system(size: 10.5, weight: .regular, design: .monospaced))
                            .foregroundStyle(Color.white.opacity(0.78))
                            .textSelection(.enabled)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(10)
                            .id("logBottom")
                    }
                    .background(Color.black.opacity(0.28))
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .padding(.horizontal, 12)
                    .padding(.bottom, 12)
                    .onChange(of: model.log) { _, _ in
                        withAnimation(.linear(duration: 0.12)) {
                            proxy.scrollTo("logBottom", anchor: .bottom)
                        }
                    }
                    .onChange(of: model.scheduledLogText) { _, _ in
                        withAnimation(.linear(duration: 0.12)) {
                            proxy.scrollTo("logBottom", anchor: .bottom)
                        }
                    }
                }
            }
        }
    }

    @ViewBuilder
    private var unusedLegacyFooter: some View {
        HStack(spacing: 10) {
            if model.scheduledIsRunning {
                Text("Night Mode scheduled run · \(model.scheduledTargetDate ?? "auction") · \(model.formattedElapsed(model.scheduledElapsedSeconds))")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(Palette.mint)
            } else if model.isRunning {
                Text("\(model.currentTask) · \(model.formattedElapsed(model.elapsedSeconds))")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(Palette.mint)
            } else if let code = model.lastExitCode {
                Text(code == 0 ? "Last run finished cleanly" : "Last run exited with code \(code)")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(code == 0 ? Palette.softText : Palette.rose)
            } else {
                Text("Ready when you are.")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(Palette.softText)
            }
            Spacer()
            Label(model.reportsBase.path, systemImage: "folder")
                .font(.system(size: 10, weight: .medium))
                .foregroundStyle(Palette.faintText)
                .lineLimit(1)
                .truncationMode(.middle)
        }
    }
}

struct DiscountBoiseScrubberApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate

    var body: some Scene {
        WindowGroup("Discount Boise Scrubber") {
            ContentView()
        }
        .defaultSize(width: 1200, height: 720)
        .windowResizability(.contentMinSize)
    }
}

enum HeadlessRunner {
    private static let fileManager = FileManager.default
    private struct EnabledMarker: Codable {
        var enabledAt: String?
    }

    private static let maxAttempts = 4
    private static let retryDelaySeconds: TimeInterval = 15 * 60
    private static let slowRetryDelaySeconds: TimeInterval = 60 * 60
    private static let runTimeoutSeconds: TimeInterval = 120 * 60
    private static let enableGraceSeconds: TimeInterval = 6 * 60 * 60

    private static var boiseCalendar: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "America/Boise") ?? .current
        return calendar
    }

    private static var resourcesURL: URL {
        Bundle.main.resourceURL ?? URL(fileURLWithPath: ".")
    }

    private static var dataDir: URL {
        let dir = ScrubberPaths.dataDir
        try? fileManager.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    private static var logsDir: URL {
        let dir = dataDir.appendingPathComponent("logs", isDirectory: true)
        try? fileManager.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    private static var stateDir: URL {
        let dir = dataDir.appendingPathComponent("nightly-state", isDirectory: true)
        try? fileManager.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    private static var scheduledReportsRoot: URL {
        let dir = dataDir.appendingPathComponent("Reports", isDirectory: true)
        try? fileManager.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    private static let isoFormatter: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()

    private static let dateKeyFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.calendar = boiseCalendar
        formatter.timeZone = TimeZone(identifier: "America/Boise") ?? .current
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter
    }()

    static func latestClosedAuctionDate(now: Date = Date()) -> String {
        let calendar = boiseCalendar
        let todayCutoff = calendar.date(bySettingHour: 22, minute: 0, second: 0, of: now) ?? now
        let target = now >= todayCutoff ? now : (calendar.date(byAdding: .day, value: -1, to: now) ?? now)
        return dateKeyFormatter.string(from: target)
    }

    private static func scheduledRunTime(for targetDate: String) -> Date? {
        guard let day = dateKeyFormatter.date(from: targetDate) else { return nil }
        return boiseCalendar.date(bySettingHour: 23, minute: 5, second: 0, of: day)
    }

    static func scheduledRunDue(now: Date = Date()) -> (due: Bool, targetDate: String) {
        let targetDate = latestClosedAuctionDate(now: now)
        guard let runTime = scheduledRunTime(for: targetDate) else { return (false, targetDate) }
        return (now >= runTime, targetDate)
    }

    private static func readEnabledAt() -> Date? {
        let markerURL = stateDir.appendingPathComponent("enabled.json")
        guard let data = try? Data(contentsOf: markerURL),
              let marker = try? JSONDecoder().decode(EnabledMarker.self, from: data),
              let value = marker.enabledAt else { return nil }
        return isoFormatter.date(from: value)
    }

    static func shouldSkipForEnableGrace(targetDate: String, enabledAt: Date?) -> Bool {
        guard let enabledAt, let runTime = scheduledRunTime(for: targetDate) else { return false }
        return runTime < enabledAt.addingTimeInterval(-enableGraceSeconds)
    }

    private static func environment() -> [String: String] {
        var env = ProcessInfo.processInfo.environment
        env["DISCOUNT_BOISE_DATA_DIR"] = dataDir.path
        env["PLAYWRIGHT_BROWSERS_PATH"] = ScrubberPaths.browsersURL.path
        env["HOME"] = fileManager.homeDirectoryForCurrentUser.path
        env["USER"] = NSUserName()
        env["PATH"] = "/usr/bin:/bin:/usr/sbin:/sbin:/usr/local/bin"
        env["LANG"] = "en_US.UTF-8"
        env["TZ"] = "America/Boise"
        return env
    }

    private static func writeJSON<T: Encodable>(_ value: T, to url: URL) {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        if let data = try? encoder.encode(value) {
            try? data.write(to: url, options: .atomic)
        }
    }

    private static func readStatus(_ url: URL) -> ScheduledRunStatus? {
        guard let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(ScheduledRunStatus.self, from: data)
    }

    private static func statusURL(for date: String) -> URL {
        stateDir.appendingPathComponent("\(date).json")
    }

    private static func latestStatusURL() -> URL {
        logsDir.appendingPathComponent("nightly-status.json")
    }

    private static func saveStatus(_ status: ScheduledRunStatus) {
        if let date = status.targetDate, !date.isEmpty {
            writeJSON(status, to: statusURL(for: date))
        }
        writeJSON(status, to: latestStatusURL())
    }

    private static func runCompleted(_ status: ScheduledRunStatus?) -> Bool {
        guard let state = status?.state else { return false }
        return state == "success" || state == "issues" || state == "empty"
    }

    private struct RunLock {
        let url: URL
        let pid: Int32
    }

    private static func acquireRunLock() -> RunLock? {
        let lockURL = stateDir.appendingPathComponent("run.lock")
        let myPid = ProcessInfo.processInfo.processIdentifier
        for _ in 0..<2 {
            do {
                try Data("\(myPid)".utf8).write(to: lockURL, options: .withoutOverwriting)
                return RunLock(url: lockURL, pid: myPid)
            } catch {
                guard let existing = try? String(contentsOf: lockURL, encoding: .utf8),
                      let otherPid = Int32(existing.trimmingCharacters(in: .whitespacesAndNewlines)) else {
                    try? fileManager.removeItem(at: lockURL)
                    continue
                }
                if otherPid > 0, Darwin.kill(otherPid, 0) == 0 || errno == EPERM {
                    return nil
                }
                try? fileManager.removeItem(at: lockURL)
            }
        }
        return nil
    }

    private struct LoginProblemDetails {
        let message: String
        let stage: String
        let postUrl: String
        let detail: String
    }

    private static func loginProblemDetails(targetDate: String, outputsDir: URL) -> LoginProblemDetails {
        let reportURL = outputsDir.appendingPathComponent("facebook-nightly-\(targetDate)-run-report.json")
        guard
            let data = try? Data(contentsOf: reportURL),
            let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
            let problem = object["loginProblem"] as? [String: Any]
        else {
            return LoginProblemDetails(
                message: "Facebook login problem — sign in with the Scrubber's Sign In button.",
                stage: "nightly",
                postUrl: "",
                detail: "exit code 2"
            )
        }
        return LoginProblemDetails(
            message: problem["message"] as? String ?? "Facebook login problem.",
            stage: object["stage"] as? String ?? "nightly",
            postUrl: problem["postUrl"] as? String ?? "",
            detail: "login problem kind: \(problem["kind"] as? String ?? "unknown")"
        )
    }

    /// Writes a blocked alert through the bundled CLI (which owns the Firebase
    /// device session) so the phone gets a push; no-op when this Mac is not
    /// connected. Bounded wait so an offline network cannot stall the schedule.
    private static func sendBlockedAlert(
        targetDate: String,
        kind: String,
        message: String,
        stage: String = "",
        postUrl: String = "",
        detail: String = ""
    ) {
        let nodeURL = ScrubberPaths.nodeURL
        let cliURL = ScrubberPaths.cliURL
        guard fileManager.isExecutableFile(atPath: nodeURL.path), fileManager.fileExists(atPath: cliURL.path) else {
            return
        }
        let alert = Process()
        alert.executableURL = nodeURL
        alert.arguments = [
            cliURL.path,
            "alert",
            "--date", targetDate,
            "--kind", kind,
            "--message", message,
            "--stage", stage,
            "--post-url", postUrl,
            "--detail", detail
        ]
        alert.currentDirectoryURL = dataDir
        alert.environment = environment()
        alert.standardOutput = FileHandle.nullDevice
        alert.standardError = FileHandle.nullDevice
        do {
            try alert.run()
            let deadline = Date().addingTimeInterval(50)
            while alert.isRunning && Date() < deadline {
                Thread.sleep(forTimeInterval: 0.15)
            }
            if alert.isRunning {
                alert.terminate()
            }
            alert.waitUntilExit()
        } catch {
            // The run status and local log still record the failure.
        }
    }

    private static func releaseRunLock(_ lock: RunLock) {
        if let owner = try? String(contentsOf: lock.url, encoding: .utf8),
           owner.trimmingCharacters(in: .whitespacesAndNewlines) == "\(lock.pid)" {
            try? fileManager.removeItem(at: lock.url)
        }
    }

    private static func rotateLogIfNeeded(_ logURL: URL) {
        guard let attrs = try? fileManager.attributesOfItem(atPath: logURL.path),
              let size = attrs[.size] as? NSNumber,
              size.intValue > 8_000_000 else { return }
        let rotated = logURL.deletingLastPathComponent().appendingPathComponent(logURL.lastPathComponent + ".1")
        try? fileManager.removeItem(at: rotated)
        try? fileManager.moveItem(at: logURL, to: rotated)
    }

    private static func terminateProcessTree(_ task: Process) {
        let pid = task.processIdentifier
        func runPkill(_ signal: String) {
            let killer = Process()
            killer.executableURL = URL(fileURLWithPath: "/usr/bin/pkill")
            killer.arguments = ["-\(signal)", "-P", "\(pid)"]
            killer.standardOutput = FileHandle.nullDevice
            killer.standardError = FileHandle.nullDevice
            try? killer.run()
            killer.waitUntilExit()
        }
        runPkill("TERM")
        task.terminate()
        let grace = Date().addingTimeInterval(10)
        while task.isRunning && Date() < grace {
            Thread.sleep(forTimeInterval: 0.25)
        }
        if task.isRunning {
            runPkill("KILL")
            Darwin.kill(pid, SIGKILL)
        }
        task.waitUntilExit()
    }

    static func runProbe() -> Int32 {
        var ok = true
        print("Night-mode probe \(isoFormatter.string(from: Date()))")
        print("Boise timezone: \(boiseCalendar.timeZone.identifier); local: \(TimeZone.current.identifier)")
        let due = scheduledRunDue()
        print("Scheduled due now: \(due.due); target date: \(due.targetDate); skip for enable grace: \(shouldSkipForEnableGrace(targetDate: due.targetDate, enabledAt: readEnabledAt()))")
        for dir in [dataDir, logsDir, stateDir, scheduledReportsRoot] {
            do {
                try fileManager.createDirectory(at: dir, withIntermediateDirectories: true)
                let probeURL = dir.appendingPathComponent(".probe-\(ProcessInfo.processInfo.processIdentifier).tmp")
                try Data("probe".utf8).write(to: probeURL)
                try fileManager.removeItem(at: probeURL)
                print("OK write: \(dir.path)")
            } catch {
                ok = false
                print("ERROR write: \(dir.path): \(error.localizedDescription)")
            }
        }

        let finder = Process()
        finder.executableURL = URL(fileURLWithPath: "/usr/bin/security")
        finder.arguments = ["find-generic-password", "-a", NSUserName(), "-s", "DiscountBoiseDeepSeek"]
        finder.standardOutput = FileHandle.nullDevice
        finder.standardError = FileHandle.nullDevice
        do {
            try finder.run()
            let deadline = Date().addingTimeInterval(5)
            while finder.isRunning && Date() < deadline {
                Thread.sleep(forTimeInterval: 0.1)
            }
            if finder.isRunning {
                finder.terminate()
                finder.waitUntilExit()
                ok = false
                print("ERROR: DeepSeek Keychain lookup timed out after 5s")
            } else {
                print("DeepSeek Keychain lookup exit: \(finder.terminationStatus) (0 = available)")
            }
        } catch {
            ok = false
            print("ERROR: DeepSeek Keychain lookup failed to start: \(error.localizedDescription)")
        }
        return ok ? 0 : 1
    }

    static func selfTestScheduler() -> Int32 {
        var failures: [String] = []
        func makeDate(_ year: Int, _ month: Int, _ day: Int, _ hour: Int, _ minute: Int, _ second: Int = 0) -> Date {
            var components = DateComponents()
            components.year = year
            components.month = month
            components.day = day
            components.hour = hour
            components.minute = minute
            components.second = second
            components.timeZone = TimeZone(identifier: "America/Boise")
            return boiseCalendar.date(from: components) ?? Date(timeIntervalSince1970: 0)
        }
        func check(_ condition: Bool, _ name: String) {
            if condition {
                print("PASS \(name)")
            } else {
                failures.append(name)
                print("FAIL \(name)")
            }
        }

        let lateEvening = makeDate(2026, 12, 28, 22, 30)
        check(latestClosedAuctionDate(now: lateEvening) == "2026-12-28", "22:30 targets same day")
        check(scheduledRunDue(now: lateEvening).due == false, "22:30 not due before 23:05")
        let runTime = makeDate(2026, 12, 28, 23, 5)
        check(latestClosedAuctionDate(now: runTime) == "2026-12-28", "23:05 targets same day")
        check(scheduledRunDue(now: runTime).due == true, "23:05 is due")
        let afterMidnight = makeDate(2026, 12, 29, 0, 30)
        check(latestClosedAuctionDate(now: afterMidnight) == "2026-12-28", "00:30 targets previous day")
        check(scheduledRunDue(now: afterMidnight).due == true, "00:30 catches up previous day")
        let beforeClose = makeDate(2026, 12, 28, 21, 59)
        check(latestClosedAuctionDate(now: beforeClose) == "2026-12-27", "21:59 targets previous day")
        check(scheduledRunDue(now: beforeClose).due == true, "21:59 catches up previous day")
        check(shouldSkipForEnableGrace(targetDate: "2026-12-27", enabledAt: lateEvening), "fresh Night Mode enable skips yesterday")
        check(!shouldSkipForEnableGrace(targetDate: "2026-12-28", enabledAt: makeDate(2026, 12, 28, 23, 30)), "enable just after 23:05 catches up tonight")
        check(!shouldSkipForEnableGrace(targetDate: "2026-12-28", enabledAt: afterMidnight), "enable at 00:30 catches up last night")
        check(shouldSkipForEnableGrace(targetDate: "2026-12-28", enabledAt: makeDate(2026, 12, 29, 10, 0)), "enable next morning skips old night")
        check(!shouldSkipForEnableGrace(targetDate: "2026-12-28", enabledAt: nil), "missing enable marker allows normal run")
        let status = ScheduledRunStatus(
            targetDate: "2026-12-28",
            state: "success",
            attempts: 1,
            startedAt: isoFormatter.string(from: runTime),
            finishedAt: isoFormatter.string(from: runTime.addingTimeInterval(1800)),
            exitCode: 0,
            logPath: "/tmp/nightly.log",
            outputsDir: "/tmp/reports",
            message: "Completed cleanly"
        )
        check(runCompleted(status), "success state counts as completed")
        var failed = status
        failed.state = "failed"
        check(!runCompleted(failed), "failed state retries")
        check(runCompleted(ScheduledRunStatus(targetDate: "x", state: "issues", attempts: 1, startedAt: nil, finishedAt: nil, exitCode: 3, logPath: nil, outputsDir: nil, message: nil)), "issues state counts as completed")
        check(runCompleted(ScheduledRunStatus(targetDate: "x", state: "empty", attempts: 1, startedAt: nil, finishedAt: nil, exitCode: 4, logPath: nil, outputsDir: nil, message: nil)), "empty state counts as completed")

        if failures.isEmpty {
            print("SCHEDULER SELF-TEST: ALL PASS")
            return 0
        }
        print("SCHEDULER SELF-TEST FAILURES: \(failures.joined(separator: ", "))")
        return 1
    }

    static func runScheduledNightly(force: Bool = false) -> Int32 {
        let nodeURL = ScrubberPaths.nodeURL
        let cliURL = ScrubberPaths.cliURL
        guard fileManager.isExecutableFile(atPath: nodeURL.path), fileManager.fileExists(atPath: cliURL.path) else {
            print("ERROR: runtime is incomplete at \(ScrubberPaths.resourcesURL.path)")
            return 1
        }

        let now = Date()
        let due = scheduledRunDue(now: now)
        let targetDate = due.targetDate
        if !force && !due.due {
            return 0
        }
        if !force && shouldSkipForEnableGrace(targetDate: targetDate, enabledAt: readEnabledAt()) {
            return 0
        }

        let existing = readStatus(statusURL(for: targetDate))
        if runCompleted(existing) && !force {
            return 0
        }
        if !force, let status = existing, status.state == "failed" {
            // Quick retries first (15 min apart), then keep trying once an hour
            // for the rest of the night so a captcha/login-blocked run resumes
            // on its own as soon as Facebook is usable again.
            let attempts = status.attempts ?? 0
            let delay = attempts >= maxAttempts ? slowRetryDelaySeconds : retryDelaySeconds
            if let finished = status.finishedAt, let finishedDate = isoFormatter.date(from: finished),
               now.timeIntervalSince(finishedDate) < delay {
                return 0
            }
        }

        guard let lock = acquireRunLock() else {
            return 0
        }
        defer { releaseRunLock(lock) }

        let rechecked = readStatus(statusURL(for: targetDate))
        if runCompleted(rechecked) && !force {
            return 0
        }

        let attempt = (rechecked?.attempts ?? existing?.attempts ?? 0) + 1
        let logURL = logsDir.appendingPathComponent("nightly-\(targetDate).log")
        rotateLogIfNeeded(logURL)
        if !fileManager.fileExists(atPath: logURL.path) {
            fileManager.createFile(atPath: logURL.path, contents: nil)
        }
        guard let logHandle = try? FileHandle(forWritingTo: logURL) else {
            print("ERROR: couldn't open scheduled log at \(logURL.path)")
            return 1
        }
        _ = try? logHandle.seekToEnd()
        defer { try? logHandle.close() }

        let writerQueue = DispatchQueue(label: "DiscountBoiseScrubber.nightly-log")
        func writeLog(_ text: String) {
            if let data = text.data(using: .utf8) {
                writerQueue.sync { try? logHandle.write(contentsOf: data) }
            }
        }

        let outputsDir = scheduledReportsRoot.appendingPathComponent(targetDate, isDirectory: true)
        try? fileManager.createDirectory(at: outputsDir, withIntermediateDirectories: true)

        var status = ScheduledRunStatus(
            targetDate: targetDate,
            state: "running",
            attempts: attempt,
            startedAt: isoFormatter.string(from: now),
            finishedAt: nil,
            exitCode: nil,
            logPath: logURL.path,
            outputsDir: outputsDir.path,
            message: "Running auto-discovery and reading lots"
        )
        saveStatus(status)

        let started = Date()
        writeLog("\n===== Discount Boise Scrubber night-mode run #\(attempt) started \(isoFormatter.string(from: started)) =====\n")
        writeLog("Target auction date: \(targetDate) (Boise); cutoff: 22:00; force: \(force)\n")
        writeLog("Output folder: \(outputsDir.path)\n\n")

        let task = Process()
        task.executableURL = nodeURL
        task.arguments = [
            cliURL.path,
            "nightly",
            "--auto",
            "--closing", "\(targetDate) 22:00",
            "--expected-posts", "0",
            "--feed",
            "--max-scrolls", "500",
            "--scroll-step-px", "1900",
            "--scroll-pause-ms", "1100",
            "--allow-unvalidated",
            "--out-dir", outputsDir.path,
            "--delay-ms", "3000",
        ]
        task.currentDirectoryURL = dataDir
        task.environment = environment()

        let pipe = Pipe()
        task.standardOutput = pipe
        task.standardError = pipe
        pipe.fileHandleForReading.readabilityHandler = { handle in
            let data = handle.availableData
            guard !data.isEmpty else { return }
            writerQueue.sync { try? logHandle.write(contentsOf: data) }
        }

        do {
            try task.run()
        } catch {
            pipe.fileHandleForReading.readabilityHandler = nil
            writeLog("ERROR: couldn't start nightly CLI: \(error.localizedDescription)\n")
            status.state = "failed"
            status.finishedAt = isoFormatter.string(from: Date())
            status.exitCode = 1
            status.message = "Couldn't start the nightly runtime"
            saveStatus(status)
            sendBlockedAlert(
                targetDate: targetDate,
                kind: "runtime-error",
                message: "The Scrubber runtime could not start.",
                detail: error.localizedDescription
            )
            print("Nightly run \(targetDate) failed to start: \(error.localizedDescription)")
            return 1
        }

        let interruptState = NightlyInterruptState()
        var signalSources: [DispatchSourceSignal] = []
        for sig in [SIGTERM, SIGINT] {
            signal(sig, SIG_IGN)
            let source = DispatchSource.makeSignalSource(signal: sig, queue: .global())
            source.setEventHandler {
                if interruptState.markStopped() {
                    terminateProcessTree(task)
                }
            }
            source.resume()
            signalSources.append(source)
        }

        var timedOut = false
        let deadline = Date().addingTimeInterval(runTimeoutSeconds)
        while task.isRunning {
            if Date() >= deadline {
                timedOut = true
                writeLog("\nTIMEOUT: nightly run exceeded \(Int(runTimeoutSeconds / 60)) minutes; terminating.\n")
                terminateProcessTree(task)
                break
            }
            Thread.sleep(forTimeInterval: 0.5)
        }
        task.waitUntilExit()
        signalSources.forEach { $0.cancel() }
        pipe.fileHandleForReading.readabilityHandler = nil
        let remaining = pipe.fileHandleForReading.readDataToEndOfFile()
        writerQueue.sync {
            if !remaining.isEmpty { try? logHandle.write(contentsOf: remaining) }
        }

        let rawExit = task.terminationStatus
        let wasStopped = interruptState.isStopped
        let exitCode = timedOut ? 124 : (wasStopped ? 143 : Int(rawExit))
        let finished = Date()
        let elapsed = Int(finished.timeIntervalSince(started))
        let state: String
        let message: String
        if timedOut {
            state = "failed"
            message = "Timed out after \(Int(runTimeoutSeconds / 60)) minutes"
        } else if wasStopped {
            state = "stopped"
            message = "Stopped before finishing (Night Mode disabled or process terminated)"
        } else if rawExit == 0 {
            state = "success"
            message = "Completed cleanly"
        } else if rawExit == 3 {
            state = "issues"
            message = "Completed with review items or missing lots"
        } else if rawExit == 2 {
            state = "failed"
            message = "Facebook login problem — sign in with the app's Sign In button"
        } else if rawExit == 4 {
            state = "empty"
            message = "No auction posts found for this date"
        } else {
            state = "failed"
            message = "Nightly run failed with exit code \(rawExit)"
        }

        status.state = state
        status.finishedAt = isoFormatter.string(from: finished)
        status.exitCode = exitCode
        status.message = message
        saveStatus(status)

        if timedOut {
            sendBlockedAlert(
                targetDate: targetDate,
                kind: "timeout",
                message: "The nightly run timed out after \(Int(runTimeoutSeconds / 60)) minutes.",
                stage: "nightly",
                detail: "exit code 124"
            )
        } else if !wasStopped {
            if rawExit == 2 {
                let problem = loginProblemDetails(targetDate: targetDate, outputsDir: outputsDir)
                sendBlockedAlert(
                    targetDate: targetDate,
                    kind: "login-problem",
                    message: problem.message,
                    stage: problem.stage,
                    postUrl: problem.postUrl,
                    detail: problem.detail
                )
            } else if rawExit == 4 {
                sendBlockedAlert(
                    targetDate: targetDate,
                    kind: "no-posts",
                    message: "No auction posts were found for \(targetDate).",
                    stage: "auto-discovery",
                    detail: "exit code 4"
                )
            } else if rawExit != 0 && rawExit != 3 {
                sendBlockedAlert(
                    targetDate: targetDate,
                    kind: "nightly-failed",
                    message: "Nightly run failed with exit code \(rawExit).",
                    stage: "nightly",
                    detail: "exit code \(rawExit); see \(logURL.lastPathComponent)"
                )
            }
        }

        writeLog("\nNightly run finished with exit code \(exitCode) (\(state)) in \(elapsed)s. Log: \(logURL.path)\n")
        print("Nightly \(targetDate) attempt \(attempt) finished: \(state) (exit \(exitCode)) in \(elapsed)s. Log: \(logURL.path)")
        return Int32(exitCode)
    }
}

@main
struct AppLauncher {
    static func main() {
        let args = CommandLine.arguments
        if args.contains("--self-test-scheduler") {
            exit(HeadlessRunner.selfTestScheduler())
        }
        if args.contains("--probe-nightly-access") {
            exit(HeadlessRunner.runProbe())
        }
        if args.contains("--run-nightly-cli") {
            let force = args.contains("--force-nightly-cli") || ProcessInfo.processInfo.environment["DISCOUNT_BOISE_FORCE_NIGHTLY"] == "1"
            exit(HeadlessRunner.runScheduledNightly(force: force))
        }
        DiscountBoiseScrubberApp.main()
    }
}
