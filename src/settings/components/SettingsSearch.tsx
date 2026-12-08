import { SearchIcon, XIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { useT } from "../../core/i18n";

export interface SearchItem {
	id: string;
	title: string;
	category: string;
	path: string;
	keywords?: string[];
}

export function SettingsSearch() {
	const t = useT();
	const navigate = useNavigate();
	const [query, setQuery] = useState("");
	const [focused, setFocused] = useState(false);
	const blurTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	useEffect(() => {
		return () => {
			if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
		};
	}, []);

	const items: SearchItem[] = useMemo(
		() => [
			// General
			{
				id: "general.language",
				title: t("settings.language.label"),
				category: t("settings.general"),
				path: "/",
			},
			{
				id: "general.autostart",
				title: t("settings.autostart.label"),
				category: t("settings.general"),
				path: "/",
				keywords: ["startup", "windows"],
			},
			{
				id: "general.monitor",
				title: t("settings.monitor.label"),
				category: t("settings.general"),
				path: "/",
				keywords: ["display", "screen"],
			},

			// Sound & Haptics
			{
				id: "sound.master",
				title: t("sound.enabled.label"),
				category: t("sound.title"),
				path: "/sound",
			},
			{
				id: "sound.volume",
				title: t("sound.volume.label"),
				category: t("sound.title"),
				path: "/sound",
			},
			{
				id: "sound.alerts",
				title: t("sound.alerts.label"),
				category: t("sound.title"),
				path: "/sound",
			},
			{
				id: "sound.volumeClicks",
				title: t("sound.volumeClicks.label"),
				category: t("sound.title"),
				path: "/sound",
			},
			{
				id: "sound.timerChimes",
				title: t("sound.timerChimes.label"),
				category: t("sound.title"),
				path: "/sound",
			},
			{
				id: "sound.output",
				title: t("sound.outputDevice.label"),
				category: t("sound.title"),
				path: "/sound",
				keywords: ["audio", "speaker", "headphones"],
			},

			// Appearance
			{
				id: "appearance.theme",
				title: t("appearance.theme.label"),
				category: t("appearance.title"),
				path: "/appearance",
			},
			{
				id: "appearance.style",
				title: t("appearance.style.label"),
				category: t("appearance.title"),
				path: "/appearance",
				keywords: ["notch", "windows island"],
			},
			{
				id: "appearance.tabsPosition",
				title: t("appearance.tabsPosition.label"),
				category: t("appearance.title"),
				path: "/appearance",
			},
			{
				id: "appearance.border",
				title: t("appearance.border.label"),
				category: t("appearance.title"),
				path: "/appearance",
				keywords: ["rim", "gradient"],
			},
			{
				id: "appearance.thickness",
				title: t("appearance.thickness.label"),
				category: t("appearance.title"),
				path: "/appearance",
			},
			{
				id: "appearance.animate",
				title: t("appearance.animate.label"),
				category: t("appearance.title"),
				path: "/appearance",
			},
			{
				id: "appearance.glow",
				title: t("appearance.glow.label"),
				category: t("appearance.title"),
				path: "/appearance",
			},
			{
				id: "appearance.idleClock",
				title: t("appearance.idleClock.label"),
				category: t("appearance.title"),
				path: "/appearance",
			},
			{
				id: "appearance.glass",
				title: t("appearance.glass.label"),
				category: t("appearance.title"),
				path: "/appearance",
				keywords: ["blur", "frosted"],
			},
			{
				id: "appearance.scale",
				title: t("appearance.scale.label"),
				category: t("appearance.title"),
				path: "/appearance",
				keywords: ["size", "zoom"],
			},
			{
				id: "appearance.settingsTheme",
				title: t("appearance.settingsTheme.label"),
				category: t("appearance.title"),
				path: "/appearance",
			},
			{
				id: "appearance.hide",
				title: t("appearance.hide.label"),
				category: t("appearance.title"),
				path: "/appearance",
			},

			// Behavior
			{
				id: "behavior.openOn",
				title: t("behavior.openOn.label"),
				category: t("behavior.title"),
				path: "/behavior",
			},
			{
				id: "behavior.closeOn",
				title: t("behavior.closeOn.label"),
				category: t("behavior.title"),
				path: "/behavior",
			},
			{
				id: "behavior.hoverDelay",
				title: t("behavior.hoverDelay.label"),
				category: t("behavior.title"),
				path: "/behavior",
			},
			{
				id: "behavior.leaveDelay",
				title: t("behavior.leaveDelay.label"),
				category: t("behavior.title"),
				path: "/behavior",
			},
			{
				id: "behavior.fullscreen",
				title: t("settings.hideInFullscreen.label"),
				category: t("behavior.title"),
				path: "/behavior",
			},
			{
				id: "behavior.avoidMaximized",
				title: t("settings.avoidMaximized.label"),
				category: t("behavior.title"),
				path: "/behavior",
			},
			{
				id: "behavior.returnToCenter",
				title: t("settings.returnToCenter.label"),
				category: t("behavior.title"),
				path: "/behavior",
			},
			{
				id: "behavior.returnDelay",
				title: t("settings.returnDelay.label"),
				category: t("behavior.title"),
				path: "/behavior",
			},

			// Modules overview
			{
				id: "modules.overview",
				title: t("modules.title"),
				category: t("settings.section.island"),
				path: "/modules",
				keywords: ["order", "tabs", "layout"],
			},

			// Music
			{
				id: "music.overview",
				title: t("music.title"),
				category: t("music.title"),
				path: "/modules/music",
				keywords: ["spotify", "player", "lyrics", "smtc"],
			},
			{
				id: "music.material",
				title: t("music.material.label"),
				category: t("music.title"),
				path: "/modules/music",
				keywords: ["liquid", "frosted", "crystal", "smoked", "adaptive", "glass"],
			},
			{
				id: "music.ambientScene",
				title: t("music.ambientScene.label"),
				category: t("music.title"),
				path: "/modules/music",
				keywords: ["aurora", "nebula", "ocean", "pulse", "minimal", "background"],
			},
			{
				id: "music.visualizerStyle",
				title: t("music.visualizerStyle.label"),
				category: t("music.title"),
				path: "/modules/music",
				keywords: ["bars", "wave", "pulse", "minimal"],
			},
			{
				id: "music.glowIntensity",
				title: t("music.glowIntensity.label"),
				category: t("music.title"),
				path: "/modules/music",
				keywords: ["glow", "subtle", "vibrant", "immersive"],
			},
			{
				id: "music.theme",
				title: t("music.theme.label"),
				category: t("music.title"),
				path: "/modules/music",
			},
			{
				id: "music.ambientGlow",
				title: t("music.ambientGlow.label"),
				category: t("music.title"),
				path: "/modules/music",
			},
			{
				id: "music.autoExpand",
				title: t("music.autoExpand.label"),
				category: t("music.title"),
				path: "/modules/music",
			},
			{
				id: "music.visualizer",
				title: t("music.visualizer.label"),
				category: t("music.title"),
				path: "/modules/music",
			},
			{
				id: "music.video",
				title: t("music.video.label"),
				category: t("music.title"),
				path: "/modules/music",
				keywords: ["pip", "youtube"],
			},
			{
				id: "music.spotify",
				title: t("music.spotify.title"),
				category: t("music.title"),
				path: "/modules/music",
				keywords: ["account", "connect", "oauth"],
			},

			// AI Agents
			{
				id: "agents.overview",
				title: t("agents.title"),
				category: t("agents.title"),
				path: "/modules/ai-agents",
				keywords: ["claude", "codex", "antigravity"],
			},
			{
				id: "agents.approve",
				title: t("agents.approveInIsland.label"),
				category: t("agents.title"),
				path: "/modules/ai-agents",
			},
			{
				id: "agents.peekOnWaiting",
				title: t("agents.peekOnWaiting.label"),
				category: t("agents.title"),
				path: "/modules/ai-agents",
			},
			{
				id: "agents.peekOnDone",
				title: t("agents.peekOnDone.label"),
				category: t("agents.title"),
				path: "/modules/ai-agents",
			},
			{
				id: "agents.peekOnLimitsReset",
				title: t("agents.peekOnLimitsReset.label"),
				category: t("agents.title"),
				path: "/modules/ai-agents",
			},
			{
				id: "agents.pulse",
				title: t("agents.pulseAnimation.label"),
				category: t("agents.title"),
				path: "/modules/ai-agents",
			},
			{
				id: "agents.completion",
				title: t("agents.completionAlert.label"),
				category: t("agents.title"),
				path: "/modules/ai-agents",
			},
			{
				id: "agents.claudeIntegration",
				title: t("claude.integration.title"),
				category: t("agents.title"),
				path: "/modules/ai-agents",
				keywords: ["hooks", "statusline", "claude"],
			},
			{
				id: "agents.claudeSoundDone",
				title: t("claude.sound.done"),
				category: t("agents.title"),
				path: "/modules/ai-agents",
				keywords: ["claude", "sound", "audio"],
			},
			{
				id: "agents.claudeSoundPermission",
				title: t("claude.sound.permission"),
				category: t("agents.title"),
				path: "/modules/ai-agents",
				keywords: ["claude", "sound", "audio"],
			},
			{
				id: "agents.codexIntegration",
				title: t("codex.integration.title"),
				category: t("agents.title"),
				path: "/modules/ai-agents",
				keywords: ["codex", "openai"],
			},
			{
				id: "agents.antigravityIntegration",
				title: t("antigravity.integration.title"),
				category: t("agents.title"),
				path: "/modules/ai-agents",
				keywords: ["antigravity", "gemini", "exe"],
			},

			// Ask Claude / Find
			{
				id: "ask.overview",
				title: t("ask.title"),
				category: t("ask.title"),
				path: "/modules/ask",
				keywords: ["claude", "ollama", "ai", "chat"],
			},
			{
				id: "find.overview",
				title: t("find.title"),
				category: t("find.title"),
				path: "/modules/find",
				keywords: ["ocr", "search", "screen"],
			},
			{
				id: "find.moveCursor",
				title: t("find.moveCursor.label"),
				category: t("find.title"),
				path: "/modules/find",
			},

			// Activities & Pop Notifications
			{
				id: "activities.popAlerts",
				title: t("activities.popAlerts.title"),
				category: t("activities.title"),
				path: "/modules/activities",
			},
			{
				id: "activities.duration",
				title: t("activities.duration.label"),
				category: t("activities.title"),
				path: "/modules/activities",
			},
			{
				id: "activities.api",
				title: t("activities.api.label"),
				category: t("activities.title"),
				path: "/modules/activities",
				keywords: ["http", "webhook"],
			},
			{
				id: "activities.charging",
				title: t("activities.alert.charging.label"),
				category: t("activities.title"),
				path: "/modules/activities",
				keywords: ["battery", "plug"],
			},
			{
				id: "activities.lowBattery",
				title: t("activities.alert.lowBattery.label"),
				category: t("activities.title"),
				path: "/modules/activities",
				keywords: ["battery"],
			},
			{
				id: "activities.powerSaver",
				title: t("activities.alert.powerSaver.label"),
				category: t("activities.title"),
				path: "/modules/activities",
				keywords: ["leaf", "eco"],
			},
			{
				id: "activities.volume",
				title: t("activities.alert.volume.label"),
				category: t("activities.title"),
				path: "/modules/activities",
				keywords: ["sound", "audio"],
			},
			{
				id: "activities.brightness",
				title: t("activities.alert.brightness.label"),
				category: t("activities.title"),
				path: "/modules/activities",
				keywords: ["sun", "screen"],
			},
			{
				id: "activities.capsLock",
				title: t("activities.alert.capsLock.label"),
				category: t("activities.title"),
				path: "/modules/activities",
				keywords: ["keyboard", "led"],
			},
			{
				id: "activities.numLock",
				title: t("activities.alert.numLock.label"),
				category: t("activities.title"),
				path: "/modules/activities",
				keywords: ["keyboard", "led"],
			},
			{
				id: "activities.wifi",
				title: t("activities.alert.wifi.label"),
				category: t("activities.title"),
				path: "/modules/activities",
				keywords: ["network", "internet"],
			},
			{
				id: "activities.airplane",
				title: t("activities.alert.airplane.label"),
				category: t("activities.title"),
				path: "/modules/activities",
				keywords: ["wireless"],
			},
			{
				id: "activities.resource",
				title: t("activities.alert.resource.label"),
				category: t("activities.title"),
				path: "/modules/activities",
				keywords: ["monitor", "usage"],
			},
			{
				id: "activities.bluetooth",
				title: t("activities.alert.bluetooth.label"),
				category: t("activities.title"),
				path: "/modules/activities",
				keywords: ["headphones", "airpods"],
			},
			{
				id: "activities.privacy",
				title: t("activities.alert.privacy.label"),
				category: t("activities.title"),
				path: "/modules/activities",
				keywords: ["mic", "webcam"],
			},

			// Notifications & Sound Deck
			{
				id: "notifications.overview",
				title: t("notifications.title"),
				category: t("notifications.title"),
				path: "/modules/notifications",
				keywords: ["whatsapp", "teams", "discord", "slack", "outlook", "mail"],
			},
			{
				id: "notifications.access",
				title: t("notifications.access.title"),
				category: t("notifications.title"),
				path: "/modules/notifications",
				keywords: ["windows", "permission", "listener"],
			},
			{
				id: "notifications.soundDeck",
				title: t("notifications.settings.showSoundDeck.label"),
				category: t("notifications.title"),
				path: "/modules/notifications",
				keywords: ["volume", "audio switcher"],
			},
			{
				id: "notifications.dnd",
				title: t("notifications.settings.doNotDisturb.label"),
				category: t("notifications.title"),
				path: "/modules/notifications",
			},
			{
				id: "notifications.quickReply",
				title: t("notifications.settings.quickReply.label"),
				category: t("notifications.title"),
				path: "/modules/notifications",
			},
			{
				id: "notifications.smartClipboard",
				title: t("notifications.settings.smartClipboard.label"),
				category: t("notifications.title"),
				path: "/modules/notifications",
			},
			{
				id: "notifications.autoDismiss",
				title: t("notifications.settings.autoDismiss.label"),
				category: t("notifications.title"),
				path: "/modules/notifications",
			},
			{
				id: "notifications.platformBadges",
				title: t("notifications.settings.platformBadges.label"),
				category: t("notifications.title"),
				path: "/modules/notifications",
			},
			{
				id: "notifications.reactionPills",
				title: t("notifications.settings.reactionPills.label"),
				category: t("notifications.title"),
				path: "/modules/notifications",
				keywords: ["emoji", "reply", "chips"],
			},
			{
				id: "notifications.privacy",
				title: t("notifications.settings.privacyMode.label"),
				category: t("notifications.title"),
				path: "/modules/notifications",
			},

			// Shelf
			{
				id: "shelf.overview",
				title: t("shelf.title"),
				category: t("shelf.title"),
				path: "/modules/shelf",
				keywords: ["files", "drop", "drag"],
			},
			{
				id: "shelf.autoClear",
				title: t("shelf.autoClear.label"),
				category: t("shelf.title"),
				path: "/modules/shelf",
			},
			{
				id: "shelf.confirmClear",
				title: t("shelf.confirmClear.label"),
				category: t("shelf.title"),
				path: "/modules/shelf",
			},
			{
				id: "shelf.defaultGrid",
				title: t("shelf.defaultGrid.label"),
				category: t("shelf.title"),
				path: "/modules/shelf",
			},

			// Clipboard
			{
				id: "clipboard.overview",
				title: t("clipboard.title"),
				category: t("clipboard.title"),
				path: "/modules/clipboard",
				keywords: ["copy", "paste", "history"],
			},
			{
				id: "clipboard.showOnCopy",
				title: t("clipboard.showOnCopy.label"),
				category: t("clipboard.title"),
				path: "/modules/clipboard",
			},
			{
				id: "clipboard.peekOnScreenshot",
				title: t("clipboard.peekOnScreenshot.label"),
				category: t("clipboard.title"),
				path: "/modules/clipboard",
				keywords: ["screenshot", "snip"],
			},
			{
				id: "clipboard.history",
				title: t("clipboard.historyLimit.label"),
				category: t("clipboard.title"),
				path: "/modules/clipboard",
				keywords: ["copy", "paste", "limit"],
			},
			{
				id: "clipboard.swatches",
				title: t("clipboard.captureColors.label"),
				category: t("clipboard.title"),
				path: "/modules/clipboard",
				keywords: ["hex", "rgb", "hsl", "color"],
			},
			{
				id: "clipboard.clearOnQuit",
				title: t("clipboard.clearOnQuit.label"),
				category: t("clipboard.title"),
				path: "/modules/clipboard",
			},
			{
				id: "clipboard.maskSecrets",
				title: t("clipboard.maskSecrets.label"),
				category: t("clipboard.title"),
				path: "/modules/clipboard",
			},

			// GitHub
			{
				id: "github.overview",
				title: t("github.title"),
				category: t("github.title"),
				path: "/modules/github",
				keywords: ["issues", "repos", "token"],
			},
			{
				id: "github.showBubble",
				title: t("github.showBubble.label"),
				category: t("github.title"),
				path: "/modules/github",
			},
			{
				id: "github.peekOnNew",
				title: t("github.peekOnNew.label"),
				category: t("github.title"),
				path: "/modules/github",
			},
			{
				id: "github.repos",
				title: t("github.repos.title"),
				category: t("github.title"),
				path: "/modules/github",
				keywords: ["repository", "follow"],
			},
			{
				id: "github.account",
				title: t("github.account.title"),
				category: t("github.title"),
				path: "/modules/github",
				keywords: ["pat", "token", "gh"],
			},

			// Pomodoro
			{
				id: "pomodoro.overview",
				title: t("pomodoro.title"),
				category: t("pomodoro.title"),
				path: "/modules/pomodoro",
				keywords: ["timer", "focus", "break"],
			},
			{
				id: "pomodoro.work",
				title: t("pomodoro.workDuration.label"),
				category: t("pomodoro.title"),
				path: "/modules/pomodoro",
				keywords: ["timer", "break"],
			},
			{
				id: "pomodoro.break",
				title: t("pomodoro.breakDuration.label"),
				category: t("pomodoro.title"),
				path: "/modules/pomodoro",
			},
			{
				id: "pomodoro.longBreak",
				title: t("pomodoro.longBreakDuration.label"),
				category: t("pomodoro.title"),
				path: "/modules/pomodoro",
			},
			{
				id: "pomodoro.rounds",
				title: t("pomodoro.roundsBeforeLongBreak.label"),
				category: t("pomodoro.title"),
				path: "/modules/pomodoro",
			},
			{
				id: "pomodoro.autoStart",
				title: t("pomodoro.autoStartBreak.label"),
				category: t("pomodoro.title"),
				path: "/modules/pomodoro",
			},
			{
				id: "pomodoro.autoStartWork",
				title: t("pomodoro.autoStartWork.label"),
				category: t("pomodoro.title"),
				path: "/modules/pomodoro",
			},
			{
				id: "pomodoro.showBubble",
				title: t("pomodoro.showBubble.label"),
				category: t("pomodoro.title"),
				path: "/modules/pomodoro",
			},
			{
				id: "pomodoro.soundChime",
				title: t("pomodoro.soundChime.label"),
				category: t("pomodoro.title"),
				path: "/modules/pomodoro",
				keywords: ["chime", "audio"],
			},

			// Hydration
			{
				id: "hydration.overview",
				title: t("hydration.title"),
				category: t("hydration.title"),
				path: "/modules/hydration",
				keywords: ["water", "drink"],
			},
			{
				id: "hydration.dailyGoal",
				title: t("hydration.goal.label"),
				category: t("hydration.title"),
				path: "/modules/hydration",
				keywords: ["water", "glasses", "ml"],
			},
			{
				id: "hydration.interval",
				title: t("hydration.interval.label"),
				category: t("hydration.title"),
				path: "/modules/hydration",
			},
			{
				id: "hydration.snooze",
				title: t("hydration.snooze.label"),
				category: t("hydration.title"),
				path: "/modules/hydration",
			},
			{
				id: "hydration.autoStart",
				title: t("hydration.autoStart.label"),
				category: t("hydration.title"),
				path: "/modules/hydration",
			},
			{
				id: "hydration.showBubble",
				title: t("hydration.showBubble.label"),
				category: t("hydration.title"),
				path: "/modules/hydration",
			},

			// System Monitor
			{
				id: "monitor.overview",
				title: t("monitor.title"),
				category: t("monitor.title"),
				path: "/modules/monitor",
				keywords: ["cpu", "ram", "memory", "performance"],
			},
			{
				id: "monitor.alerts",
				title: t("monitor.alerts.label"),
				category: t("monitor.title"),
				path: "/modules/monitor",
			},
			{
				id: "monitor.showBubble",
				title: t("monitor.showBubble.label"),
				category: t("monitor.title"),
				path: "/modules/monitor",
			},
			{
				id: "monitor.spikes",
				title: t("monitor.cpuThreshold.label"),
				category: t("monitor.title"),
				path: "/modules/monitor",
			},
			{
				id: "monitor.ram",
				title: t("monitor.ramThreshold.label"),
				category: t("monitor.title"),
				path: "/modules/monitor",
			},
			{
				id: "monitor.refresh",
				title: t("monitor.pollRate.label"),
				category: t("monitor.title"),
				path: "/modules/monitor",
			},

			// Clock & Calendar
			{
				id: "clock.overview",
				title: t("clock.title"),
				category: t("clock.title"),
				path: "/modules/clock",
				keywords: ["calendar", "google", "ics", "reminders"],
			},
			{
				id: "clock.remind",
				title: t("calendar.remind.label"),
				category: t("clock.title"),
				path: "/modules/clock",
			},
			{
				id: "clock.remindMinutes",
				title: t("calendar.remindMinutes.label"),
				category: t("clock.title"),
				path: "/modules/clock",
			},
			{
				id: "clock.eventReminders",
				title: t("calendar.eventReminders.label"),
				category: t("clock.title"),
				path: "/modules/clock",
			},
			{
				id: "clock.remindSound",
				title: t("calendar.remindSound.label"),
				category: t("clock.title"),
				path: "/modules/clock",
			},
			{
				id: "clock.google",
				title: t("calendar.google.title"),
				category: t("clock.title"),
				path: "/modules/clock",
			},
			{
				id: "clock.ics",
				title: t("calendar.ics.title"),
				category: t("clock.title"),
				path: "/modules/clock",
				keywords: ["ical", "feed", "webcal"],
			},
			{
				id: "clock.calendars",
				title: t("calendar.calendars.title"),
				category: t("clock.title"),
				path: "/modules/clock",
			},

			// Shortcuts
			{
				id: "shortcuts.overview",
				title: t("shortcuts.title"),
				category: t("shortcuts.title"),
				path: "/shortcuts",
				keywords: ["hotkey", "keybind", "mute"],
			},
			{
				id: "shortcuts.mute",
				title: t("shortcuts.mute"),
				category: t("shortcuts.title"),
				path: "/shortcuts",
				keywords: ["mic", "microphone", "ctrl+alt+m"],
			},

			// Plugins
			{
				id: "plugins.overview",
				title: t("plugins.title"),
				category: t("plugins.title"),
				path: "/plugins",
				keywords: ["extensions", "marketplace", "sources"],
			},

			// About & Updates
			{
				id: "about.overview",
				title: t("settings.about.title"),
				category: t("settings.about.title"),
				path: "/about",
				keywords: ["version", "license", "github"],
			},
			{
				id: "about.source",
				title: t("settings.about.source"),
				category: t("settings.about.title"),
				path: "/about",
				keywords: ["github", "repository"],
			},
			{
				id: "about.updates",
				title: t("settings.about.updates.label"),
				category: t("settings.about.title"),
				path: "/about",
				keywords: ["update", "check"],
			},
			{
				id: "about.license",
				title: t("settings.about.license"),
				category: t("settings.about.title"),
				path: "/about",
				keywords: ["gpl", "open source"],
			},
		],
		[t],
	);

	const results = useMemo(() => {
		const q = query.trim().toLowerCase();
		if (!q) return [];
		return items
			.filter(
				(item) =>
					item.title.toLowerCase().includes(q) ||
					item.category.toLowerCase().includes(q) ||
					item.keywords?.some((k) => k.toLowerCase().includes(q)),
			)
			.slice(0, 12);
	}, [query, items]);

	const handleSelect = (path: string) => {
		navigate(path);
		setQuery("");
		setFocused(false);
	};

	return (
		<div className="relative w-full px-2.5 pb-2">
			<div className="relative flex items-center">
				<SearchIcon size={13} className="pointer-events-none absolute left-2.5 text-text-faint" />
				<input
					type="text"
					value={query}
					onChange={(e) => setQuery(e.target.value)}
					onFocus={() => {
						if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
						setFocused(true);
					}}
					onBlur={() => {
						blurTimerRef.current = setTimeout(() => setFocused(false), 200);
					}}
					placeholder={t("settings.searchPlaceholder")}
					className="h-8 w-full rounded-lg bg-white/6 pl-8 pr-7 text-[12px] text-text placeholder:text-text-faint border border-hairline focus:border-[var(--accent,#38bdf8)] focus:bg-white/10 focus:outline-none transition-colors"
				/>
				{query && (
					<button
						type="button"
						onClick={() => setQuery("")}
						className="absolute right-2 text-text-faint hover:text-text cursor-pointer"
					>
						<XIcon size={12} />
					</button>
				)}
			</div>

			{/* Search Dropdown Popover */}
			{focused && results.length > 0 && (
				<div className="absolute top-10 left-2.5 right-2.5 z-50 flex flex-col rounded-xl bg-card backdrop-blur-xl border border-hairline p-1 shadow-2xl overflow-hidden max-h-72 overflow-y-auto">
					{results.map((r) => (
						<button
							key={r.id}
							type="button"
							onMouseDown={() => handleSelect(r.path)}
							className="flex flex-col items-start gap-0.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-white/10 transition-colors cursor-pointer"
						>
							<span className="text-[12px] font-semibold text-text">{r.title}</span>
							<span className="text-[10px] text-text-dim">{r.category}</span>
						</button>
					))}
				</div>
			)}
		</div>
	);
}
