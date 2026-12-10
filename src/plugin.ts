import { createBdApiCompat } from './compat';
declare const require: any;
const BdApi = createBdApiCompat();

/**
 * @name AutoQuestEnhanced
 * @description Auto-completes game/stream/activity quests and keeps video quests running in the background. Fork of AutoQuestComplete. (Accept the quest manually first.)
 * @version 1.0.0
 * @author LycorisWave
 * @authorLink https://github.com/LycorisWave
 * @website https://github.com/LycorisWave/AutoQuestEnhanced
 * @source https://raw.githubusercontent.com/LycorisWave/AutoQuestEnhanced/main/AutoQuestEnhanced.plugin.js
 * @note Fork of AutoQuestComplete; original by @aamiaa, published by Xenon Colt. Maintained by LycorisWave. License: GPL-3.0
 */

const config = {
    main: 'AutoQuestEnhanced.plugin.js',
    info: {
        name: 'AutoQuestEnhanced',
        authorId: "",
        website: "https://github.com/LycorisWave/AutoQuestEnhanced",
        version: "1.0.0",
        description: "Auto-completes game/stream/activity quests and keeps video quests running in the background. Fork of AutoQuestComplete.",
        author: [
            {
                name: "LycorisWave",
                plugin_author: "LycorisWave (fork) - original by aamiaa & Xenon Colt",
                github_username: "LycorisWave",
                link: "https://github.com/LycorisWave/AutoQuestEnhanced"
            }
        ],
        github: "https://github.com/LycorisWave/AutoQuestEnhanced",
        invite: "",
        github_raw: "https://raw.githubusercontent.com/LycorisWave/AutoQuestEnhanced/main/AutoQuestEnhanced.plugin.js"
    },
    changelog: [
        {
            title: "Small Fix",
            type: "fixed",
            items: [
                "Fix where running plugin will disconnect you sometime",
            ]
        }
    ],
    settingsPanel: [
        {
            type: "switch",
            id: "enableNotify",
            name: "New Quest Notification",
            note: "Enable/Disable notification when a new quest is available.",
            value: true
        },
        {
            type: "switch",
            id: "keepVideoInBackground",
            name: "Keep Video Quests Running in Background",
            note: "Stops Discord from pausing a manually-watched quest video when you switch to another app (spoofs window focus/visibility). Side effect: you will always appear 'active' while the plugin is on.",
            value: true
        }
    ]
}

const { Webpack, UI, Logger, Data, Utils } = BdApi;

class AutoQuestEnhanced {
    constructor() {
        this._config = config;
        this._questsStore = Webpack.Stores.QuestStore;
        this._boundHandleQuestChange = this.handleQuestChange.bind(this);
        this._boundNewQuestHandler = this.handleNewQuest.bind(this);
        this._activeQuestId = null;
        this._activeQuestName = null;
        this._unsupportedQuests = new Set();
        this.settings;

        try {
            let currentVersionInfo = {};
            try {
                currentVersionInfo = Object.assign({}, { version: this._config.info.version, hasShownChangelog: false }, Data.load(this._config.info.name, "currentVersionInfo"));
            } catch (err) {
                currentVersionInfo = { version: this._config.info.version, hasShownChangelog: false };
            }
            if (this._config.info.version != currentVersionInfo.version) currentVersionInfo.hasShownChangelog = false;
            currentVersionInfo.version = this._config.info.version;
            Data.save(this._config.info.name, "currentVersionInfo", currentVersionInfo);

            this.checkForUpdate();

            if (!currentVersionInfo.hasShownChangelog) {
                UI.showChangelogModal({
                    title: "AutoQuestEnhanced Changelog",
                    subtitle: this._config.info.version,
                    changes: this._config.changelog
                });
                currentVersionInfo.hasShownChangelog = true;
                Data.save(this._config.info.name, "currentVersionInfo", currentVersionInfo);
            }
        }
        catch (err) {
            Logger.error(this._config.info.name, err);
        }
    }

    start() {
        this.settings = Data.load(this._config.info.name, "settings") || this._config.settingsPanel.reduce((acc, setting) => {
            acc[setting.id] = setting.value;
            return acc;
        }, {});
        if (this.settings.keepVideoInBackground !== false) this._spoofPresence();
        try {
            if (this._questsStore && this._questsStore.addChangeListener) {
                this._questsStore.addChangeListener(this._boundHandleQuestChange);
                this._questsStore.addChangeListener(this._boundNewQuestHandler);
            }
            const quest = [...this._questsStore.quests.values()].find(x =>
                x.id !== "1248385850622869556" &&
                x.userStatus?.enrolledAt &&
                !x.userStatus?.completedAt &&
                new Date(x.config.expiresAt).getTime() > Date.now()
            );

            if (this._questsStore && quest) {
                this._activeQuestId = quest.config.application.id;
                this._activeQuestName = quest.config.application.name;
                this.runQuest(quest);
            }
        } catch (e) {
            Logger.error(this._config.info.name, "Error while starting AutoQuestEnhanced", e);
            UI.showToast("Error while starting AutoQuestEnhanced", {type:"error"});
        }
    }

    stop() {
        if (this._questsStore && this._questsStore.removeChangeListener) {
            this._questsStore.removeChangeListener(this._boundHandleQuestChange);
        }
        this._unsupportedQuests.clear();
        this._destroyTimerWorker();
        this._restorePresence();
    }

    _getTimerWorker() {
        if (this._timerWorker) return this._timerWorker;
        const workerScript = `
            const timers = new Map();
            self.onmessage = (e) => {
                const { id, ms, cmd } = e.data;
                if (cmd === "start") {
                    timers.set(id, setTimeout(() => {
                        timers.delete(id);
                        self.postMessage(id);
                    }, ms));
                } else if (cmd === "cancel") {
                    clearTimeout(timers.get(id));
                    timers.delete(id);
                }
            };
        `;
        const blob = new Blob([workerScript], { type: "application/javascript" });
        this._timerWorkerUrl = URL.createObjectURL(blob);
        this._timerCallbacks = new Map();
        this._timerId = 0;
        const worker = new Worker(this._timerWorkerUrl);
        worker.onmessage = (e) => {
            const cb = this._timerCallbacks.get(e.data);
            if (cb) {
                this._timerCallbacks.delete(e.data);
                cb();
            }
        };
        this._timerWorker = worker;
        return worker;
    }

    _sleep(ms) {
        return new Promise(resolve => {
            let worker;
            try {
                worker = this._getTimerWorker();
            } catch (e) {
                setTimeout(resolve, ms);
                return;
            }
            const id = ++this._timerId;
            this._timerCallbacks.set(id, resolve);
            worker.postMessage({ cmd: "start", id, ms });
        });
    }

    _destroyTimerWorker() {
        if (this._timerWorker) {
            try { this._timerWorker.terminate(); } catch (e) { }
            this._timerWorker = null;
        }
        if (this._timerWorkerUrl) {
            try { URL.revokeObjectURL(this._timerWorkerUrl); } catch (e) { }
            this._timerWorkerUrl = null;
        }
        if (this._timerCallbacks) this._timerCallbacks.clear();
    }

    _spoofPresence() {
        if (this._presenceSpoofed) return;
        this._presenceSpoofed = true;
        try {
            document.hasFocus = () => true;
            Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
            Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
            Object.defineProperty(document, "webkitHidden", { configurable: true, get: () => false });
            Object.defineProperty(document, "webkitVisibilityState", { configurable: true, get: () => "visible" });

            this._presenceBlocker = e => e.stopImmediatePropagation();
            document.addEventListener("visibilitychange", this._presenceBlocker, true);
            document.addEventListener("webkitvisibilitychange", this._presenceBlocker, true);
            window.addEventListener("blur", this._presenceBlocker, true);

            const focusTarget = document.documentElement;
            const ensureFocusedClass = () => {
                if (!focusTarget.classList.contains("app-focused")) focusTarget.classList.add("app-focused");
                if (focusTarget.classList.contains("app-unfocused")) focusTarget.classList.remove("app-unfocused");
            };
            ensureFocusedClass();
            this._focusObserverTarget = focusTarget;
            this._focusObserver = new MutationObserver(ensureFocusedClass);
            this._focusObserver.observe(focusTarget, { attributes: true, attributeFilter: ["class"] });

            let WindowStore = BdApi.Webpack.Stores.WindowStore;
            if (!WindowStore) {
                WindowStore = BdApi.Webpack.getModule(m =>
                    m?._dispatchToken && typeof m?.isFocused === "function" && typeof m?.isVisible === "function"
                );
            }
            if (WindowStore) {
                this._windowStore = WindowStore;
                if (typeof WindowStore.isFocused === "function") {
                    this._origIsFocused = WindowStore.isFocused;
                    WindowStore.isFocused = () => true;
                }
                if (typeof WindowStore.isVisible === "function") {
                    this._origIsVisible = WindowStore.isVisible;
                    WindowStore.isVisible = () => true;
                }
                Logger.info(this._config.info.name, "WindowStore focus spoofed.");
            } else {
                Logger.info(this._config.info.name, "WindowStore not found - relying on DOM/class spoof only.");
            }

            Logger.info(this._config.info.name, "Presence spoof enabled: window will always appear focused/visible.");
        } catch (err) {
            Logger.error(this._config.info.name, "Failed to enable presence spoof", err);
        }
    }

    _restorePresence() {
        if (!this._presenceSpoofed) return;
        this._presenceSpoofed = false;
        try {
            delete document.hasFocus;
            delete document.hidden;
            delete document.visibilityState;
            delete document.webkitHidden;
            delete document.webkitVisibilityState;
            if (this._presenceBlocker) {
                document.removeEventListener("visibilitychange", this._presenceBlocker, true);
                document.removeEventListener("webkitvisibilitychange", this._presenceBlocker, true);
                window.removeEventListener("blur", this._presenceBlocker, true);
                this._presenceBlocker = null;
            }
            if (this._focusObserver) {
                this._focusObserver.disconnect();
                this._focusObserver = null;
                this._focusObserverTarget = null;
            }
            if (this._windowStore) {
                if (this._origIsFocused) this._windowStore.isFocused = this._origIsFocused;
                if (this._origIsVisible) this._windowStore.isVisible = this._origIsVisible;
                this._windowStore = null;
                this._origIsFocused = null;
                this._origIsVisible = null;
            }
        } catch (err) {
            Logger.error(this._config.info.name, "Failed to restore presence", err);
        }
    }

    getSettingsPanel() {
        for (const settings of this._config.settingsPanel) {
            settings.value = this.settings[settings.id];
        }

        return UI.buildSettingsPanel({
            settings: this._config.settingsPanel,
            onChange: (category, id, value) => {
                this.settings[id] = value;
                Data.save(this._config.info.name, "settings", this.settings);
                if (id === "keepVideoInBackground") {
                    if (value) this._spoofPresence();
                    else this._restorePresence();
                }
            }
        });
    }

    handleNewQuest() {
        const quest = [...this._questsStore.quests.values()].find(x =>
            x.id !== "1248385850622869556" &&
            x.userStatus?.enrolledAt &&
            !x.userStatus?.completedAt &&
            new Date(x.config.expiresAt).getTime() > Date.now()
        );

        const new_quest = [...this._questsStore.quests.values()].find(x =>
            x.id !== "1248385850622869556" &&
            !x.userStatus?.enrolledAt &&
            !x.userStatus?.completedAt &&
            new Date(x.config.expiresAt).getTime() > Date.now()
        );

        if (new_quest && quest && new_quest !== quest && this.settings.enableNotify) {
            this.showQuestNotification(new_quest);
        }
    }

    showQuestNotification(quest, reminder = false) {
        if (!quest) return;
        const title = reminder ? `Reminder: New Quest Available!` : `New Quest Available!`;
        const openQuests = () => {
            try {
                const quest_link = document.querySelector('a[href="/quest-home"]');

                if (quest_link) {
                    quest_link.click();
                    return;
                }

                window.history.pushState({}, "", "/quest-home");
                window.dispatchEvent(new PopStateEvent("popstate"));

            } catch (err) {
                Logger.error(this._config.info.name, "Failed to open quests page", err);
            }
        };
        const focusQuestContainer = () => {
            const quest_title_id = `quest-tile-${quest.id}`;
            let attempts = 0;

            const highlight_container = () => {
                const quest_container = document.getElementById(quest_title_id);

                if (!quest_container) {
                    if (attempts++ < 20) {
                        setTimeout(highlight_container, 250);
                    }
                    return;
                }

                quest_container.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
                quest_container.setAttribute("tabindex", "-1");
                quest_container.focus({ preventScroll: true });

                const originalOutline = quest_container.style.outline;
                const originalOutlineOffset = quest_container.style.outlineOffset;
                const originalBoxShadow = quest_container.style.boxShadow;
                const originalTransition = quest_container.style.transition;

                quest_container.style.transition = "box-shadow 180ms ease, outline 180ms ease";
                quest_container.style.outline = "3px solid rgba(88, 101, 242, 0.95)";
                quest_container.style.outlineOffset = "6px";
                quest_container.style.boxShadow = "0 0 0 8px rgba(88, 101, 242, 0.2)";

                setTimeout(() => {
                    if (!quest_container.isConnected) return;
                    quest_container.style.outline = originalOutline;
                    quest_container.style.outlineOffset = originalOutlineOffset;
                    quest_container.style.boxShadow = originalBoxShadow;
                    quest_container.style.transition = originalTransition;
                }, 5000);
            };

            setTimeout(highlight_container, 250);
        };
        UI.showNotification({
            title: title,
            content: `Please accept the quest "${quest.config.application.name}" to start auto completing.`,
            type: "info",
            duration: 5 * 60 * 1000,
            actions: [
                {
                    label: "Go to Quests",
                    onClick: () => {
                        openQuests();
                        focusQuestContainer();
                    }
                },
                {
                    label: "Remind Me Later",
                    onClick: () => {
                        setTimeout(() => {
                            this.showQuestNotification(quest, true);
                        }, 60 * 60 * 1000);
                    }
                }
            ]
        })
    }

    handleQuestChange() {
        const quest = [...this._questsStore.quests.values()].find(x =>
            x.id !== "1248385850622869556" &&  !this._unsupportedQuests.has(x.config.application.id) &&
            x.userStatus?.enrolledAt &&
            !x.userStatus?.completedAt &&
            new Date(x.config.expiresAt).getTime() > Date.now()
        );

        if (quest && quest.config.application.id !== this._activeQuestId) {
            this._activeQuestId = quest.config.application.id;
            this._activeQuestName = quest.config.application.name;
            UI.showToast(`New quest found: ${this._activeQuestName}`, {type:"info"});
            this.runQuest(quest);
        }
    }

    runQuest(quest) {
        try {
            delete window.$;

            let ApplicationStreamingStore = Webpack.Stores.ApplicationStreamingStore;
            let FluxDispatcher = Webpack.getByKeys('dispatch', 'subscribe', 'register', { searchExports: true });
            let api = Webpack.getModule(m => m?.Bo?.get)?.Bo;
            let RunningGameStore = Webpack.Stores.RunningGameStore;

            if (!quest) {
                Logger.info(this._config.info.name, "No uncompleted quests found.");
                UI.showToast("No uncompleted quests found.", { type: "info" });
                return;
            }

            const pid = Math.floor(Math.random() * 30000) + 1000;
            const taskName = ["WATCH_VIDEO", "PLAY_ON_DESKTOP", "STREAM_ON_DESKTOP", "PLAY_ACTIVITY", "WATCH_VIDEO_ON_MOBILE", "ACHIEVEMENT_IN_ACTIVITY"]
                .find(x => quest.config.taskConfigV2.tasks[x] != null);
            const secondsNeeded = quest.config.taskConfigV2.tasks[taskName].target;
            let secondsDone = quest.userStatus?.progress?.[taskName]?.value ?? 0;

            if (taskName === "WATCH_VIDEO" || taskName === "WATCH_VIDEO_ON_MOBILE") {
                Logger.info(this._config.info.name, "Video quest detected - watch manually (auto-spoof removed).");
                UI.showToast(`"${this._activeQuestName}" is a video quest - watch it manually. The plugin keeps the window "focused" so you can do other things.`, { type: "info" });
            }
            else if (taskName === "PLAY_ON_DESKTOP") {
                api.get({ url: `/applications/public?application_ids=${this._activeQuestId}` }).then(res => {
                    const appData = res.body[0];
                    const exeName = appData.executables?.find(x => x.os === "win32")?.name?.replace(">", "") ?? appData.name.replace(/[\/\\:*?"<>|]/g, "");
                    const fakeGame = {
                        cmdLine: `C:\\Program Files\\${appData.name}\\${exeName}`,
                        exeName,
                        exePath: `c:/program files/${appData.name.toLowerCase()}/${exeName}`,
                        hidden: false,
                        isLauncher: false,
                        id: this._activeQuestId,
                        name: appData.name,
                        pid: pid,
                        pidPath: [pid],
                        processName: appData.name,
                        start: Date.now(),
                    };
                    const realGames = RunningGameStore.getRunningGames();
                    const fakeGames = [fakeGame];
                    const realGetRunningGames = RunningGameStore.getRunningGames;
                    const realGetGameForPID = RunningGameStore.getGameForPID;
                    RunningGameStore.getRunningGames = () => fakeGames;
                    RunningGameStore.getGameForPID = (pid) => fakeGames.find(x => x.pid === pid);
                    FluxDispatcher.dispatch({ type: "RUNNING_GAMES_CHANGE", removed: realGames, added: [fakeGame], games: fakeGames });

                    let fn = data => {
                        let progress = quest.config.configVersion === 1 ? data.userStatus.streamProgressSeconds : Math.floor(data.userStatus.progress.PLAY_ON_DESKTOP.value);
                        Logger.info(this._config.info.name, `Quest progress: ${progress}/${secondsNeeded}`);
                        UI.showToast(`Quest progress: ${progress}/${secondsNeeded}`, { type: "info" });
                        if (progress >= secondsNeeded) {
                            Logger.info(this._config.info.name, "Quest completed!");
                            UI.showToast("Quest completed!", { type: "success" });
                            RunningGameStore.getRunningGames = realGetRunningGames;
                            RunningGameStore.getGameForPID = realGetGameForPID;
                            FluxDispatcher.dispatch({ type: "RUNNING_GAMES_CHANGE", removed: [fakeGame], added: [], games: [] });
                            FluxDispatcher.unsubscribe("QUESTS_SEND_HEARTBEAT_SUCCESS", fn);
                        }
                    };
                    FluxDispatcher.subscribe("QUESTS_SEND_HEARTBEAT_SUCCESS", fn);
                    Logger.info(this._config.info.name, `Spoofed game to ${this._activeQuestName}. Wait ~${Math.ceil((secondsNeeded - secondsDone) / 60)} min.`);
                    UI.showToast(`Spoofed game to ${this._activeQuestName}. Wait ~${Math.ceil((secondsNeeded - secondsDone) / 60)} min.`, { type: "info" });
                });
            }
            else if (taskName === "STREAM_ON_DESKTOP") {
                this._originalStreamerFunc = ApplicationStreamingStore.getStreamerActiveStreamMetadata;
                ApplicationStreamingStore.getStreamerActiveStreamMetadata = () => ({
                    id: this._activeQuestId,
                    pid,
                    sourceName: null
                });
                let fn = data => {
                    let progress = quest.config.configVersion === 1 ? data.userStatus.streamProgressSeconds : Math.floor(data.userStatus.progress.STREAM_ON_DESKTOP.value);
                    Logger.info(this._config.info.name, `Quest progress: ${progress}/${secondsNeeded}`);
                    UI.showToast(`Quest progress: ${progress}/${secondsNeeded}`, { type: "info" });
                    if (progress >= secondsNeeded) {
                        Logger.info(this._config.info.name, "Quest completed!");
                        UI.showToast("Quest completed!", { type: "success" });
                        ApplicationStreamingStore.getStreamerActiveStreamMetadata = this._originalStreamerFunc;
                        FluxDispatcher.unsubscribe("QUESTS_SEND_HEARTBEAT_SUCCESS", fn);
                    }
                };
                FluxDispatcher.subscribe("QUESTS_SEND_HEARTBEAT_SUCCESS", fn);
                Logger.info(this._config.info.name, `Spoofed stream to ${this._activeQuestName}. Stream ~${Math.ceil((secondsNeeded - secondsDone) / 60)} min. (Need at least one VC peer)`);
                UI.showToast(`Spoofed stream to ${this._activeQuestName}. Stream ~${Math.ceil((secondsNeeded - secondsDone) / 60)} min. (Need at least one VC peer)`, { type: "info" });
            }
            else if (taskName === "PLAY_ACTIVITY") {
                const channelId = Webpack.Stores.ChannelStore.getSortedPrivateChannels()[0]?.id ||
                    Object.values(Webpack.Stores.GuildChannelStore.getAllGuilds()).find(x => x && x.VOCAL.length > 0).VOCAL[0].channel.id;
                const streamKey = `call:${channelId}:1`;
                (async () => {
                    Logger.info(this._config.info.name, "Completing quest", this._activeQuestName, "-", quest.config.messages.questName);
                    UI.showToast(`Completing quest ${this._activeQuestName} - ${quest.config.messages.questName}`, { type: "info" });
                    while (true) {
                        const res = await api.post({ url: `/quests/${quest.id}/heartbeat`, body: { stream_key: streamKey, terminal: false } });
                        const progress = res.body.progress.PLAY_ACTIVITY.value;
                        Logger.info(this._config.info.name, `Quest progress: ${progress}/${secondsNeeded}`);
                        UI.showToast(`Quest progress: ${progress}/${secondsNeeded}`, { type: "info" });
                        await this._sleep(20000);
                        if (progress >= secondsNeeded) {
                            await api.post({ url: `/quests/${quest.id}/heartbeat`, body: { stream_key: streamKey, terminal: true } });
                            break;
                        }
                    }
                    Logger.info(this._config.info.name, "Quest completed!");
                    UI.showToast("Quest completed!", { type: "success" });
                })();
            }
            else if (taskName === "ACHIEVEMENT_IN_ACTIVITY") {
                if (this._unsupportedQuests.has(this._activeQuestId)) return;
                this._unsupportedQuests.add(this._activeQuestId);
                UI.showConfirmationModal("Unsupported Quest Task", [`The quest "${this._activeQuestName}" has an unsupported Quest type: ${taskName}.`, "AutoQuestEnhanced will not be able to complete this quest. Because it's a server-side quest.\n  **Please complete it manually**."], {
                    confirmText: "Go to Quest",
                    onConfirm: async (e) => {
                        open(`/quests/${quest.id}`);
                    }
                });
                setTimeout(() => this.handleQuestChange(), 5000);
            }
        } catch (err) {
            UI.showConfirmationModal("Error", ["An error occurred while trying to complete the quest. Please reach out to developer with the following information:", `Quest Name: ${this._activeQuestName}`, `Error: ${err.message}`, `Or click to send report to create an issue on github`], {
                confirmText: "Report Issue",
                onConfirm: async (e) => {
                    const issueTitle = encodeURIComponent(`Error while completing quest: ${this._activeQuestName}`);
                    const issueBody = encodeURIComponent(`**Quest Name:** ${this._activeQuestName}\n**Error:** ${e.message}\n**Stack Trace:**\n\`\`\`${e.stack}\`\`\``);
                    const issueUrl = `https://github.com/LycorisWave/AutoQuestEnhanced/issues/new?title=${issueTitle}&body=${issueBody}`;
                    open(issueUrl);
                },
            })
        }
    }

    async checkForUpdate() {
        try {
            let fileContent = await (await fetch(this._config.info.github_raw, { headers: { "User-Agent": "BetterDiscord" } })).text();
            let remoteMeta = this.parseMeta(fileContent);
            if (Utils.semverCompare(this._config.info.version, remoteMeta.version) > 0) {
                this.newUpdateNotify(remoteMeta, fileContent);
            }
        }
        catch (err) {
            Logger.error(this._config.info.name, err);
        }

    }

    newUpdateNotify(remoteMeta, remoteFile) {
        Logger.info(this._config.info.name, "A new update is available!");

        UI.showNotification({
            title: `${this._config.info.name} Update Available!`,
            content: `Version ${remoteMeta.version} is now available!`,
            type: "info",
            duration: 1/0,
            actions: [
                {
                    label: "Update Now",
                    onClick: async (e) => {
                        if (remoteFile) {
                            await new Promise(r => require("fs").writeFile(require("path").join(BdApi.Plugins.folder, `${this._config.info.name}.plugin.js`), remoteFile, r));
                            try {
                                let currentVersionInfo = Data.load(this._config.info.name, "currentVersionInfo");
                                currentVersionInfo.hasShownChangelog = false;
                                Data.save(this._config.info.name, "currentVersionInfo", currentVersionInfo);
                            } catch (err) {
                                UI.showToast("An error occurred when trying to download the update!", { type: "error" });
                                Logger.error(this._config.info.name, "An error occurred when trying to download the update!", err);
                            }
                        }
                    }
                },
                {
                    label: "Update Later",
                    onClick: () => { }
                }
            ]
        })
    }

    parseMeta(fileContent) {
        const meta = {};
        const regex = /@([a-zA-Z]+)\s+(.+)/g;
        let match;
        while ((match = regex.exec(fileContent)) !== null) {
            meta[match[1]] = match[2].trim();
        }
        return meta;
    }
}

export { AutoQuestEnhanced };
