import { useEffect, useState } from "react";
import type { MusicState } from "./useMusic";

export interface LyricLine {
	timeMs: number;
	text: string;
}

export interface LyricsState {
	track: string;
	artist: string;
	lines: LyricLine[];
	plainLyrics?: string;
	loading: boolean;
	error: boolean;
}

/** Parses standard LRC format strings ([mm:ss.xx] Lyric text) */
export function parseLrc(lrcText: string): LyricLine[] {
	if (!lrcText) return [];
	const lines = lrcText.split("\n");
	const result: LyricLine[] = [];
	const timeReg = /\[(\d{1,3}):(\d{2})\.?(\d{2,3})?\]/g;

	for (const rawLine of lines) {
		const line = rawLine.trim();
		if (!line) continue;

		const text = line.replace(/\[\d{1,3}:\d{2}\.?\d{0,3}\]/g, "").trim();
		if (!text) continue;

		timeReg.lastIndex = 0;
		for (let match = timeReg.exec(line); match !== null; match = timeReg.exec(line)) {
			const minutes = Number.parseInt(match[1] || "0", 10);
			const seconds = Number.parseInt(match[2] || "0", 10);
			const millisStr = (match[3] || "0").padEnd(3, "0").slice(0, 3);
			const millis = Number.parseInt(millisStr, 10);
			const timeMs = minutes * 60_000 + seconds * 1000 + millis;
			result.push({ timeMs, text });
		}
	}

	return result.sort((a, b) => a.timeMs - b.timeMs);
}

/**
 * Automatically queries LRCLIB for synchronized lyrics of the active track
 * and returns the current synchronized lyric line matching live playback time.
 */
export function useLyrics(music: MusicState | undefined, livePositionMs: number) {
	const [state, setState] = useState<LyricsState>({
		track: "",
		artist: "",
		lines: [],
		loading: false,
		error: false,
	});

	const trackTitle = music?.title?.trim() || "";
	const trackArtist = music?.artist?.trim() || "";
	const durationSeconds = music?.durationMs ? Math.round(music.durationMs / 1000) : 0;

	useEffect(() => {
		if (!trackTitle || !trackArtist) {
			setState({ track: "", artist: "", lines: [], loading: false, error: false });
			return;
		}

		const controller = new AbortController();
		setState((prev) => ({ ...prev, loading: true, error: false }));

		const fetchLyrics = async () => {
			try {
				const params = new URLSearchParams({
					track_name: trackTitle,
					artist_name: trackArtist,
				});
				if (durationSeconds > 0) {
					params.set("duration", durationSeconds.toString());
				}

				let res = await fetch(`https://lrclib.net/api/get?${params.toString()}`, { signal: controller.signal });
				if (res.status === 404 && durationSeconds > 0) {
					params.delete("duration");
					res = await fetch(`https://lrclib.net/api/get?${params.toString()}`, { signal: controller.signal });
				}
				if (!res.ok) {
					if (!controller.signal.aborted) {
						setState({ track: trackTitle, artist: trackArtist, lines: [], loading: false, error: true });
					}
					return;
				}

				const data = await res.json();
				if (controller.signal.aborted) return;

				const parsedLines = data.syncedLyrics ? parseLrc(data.syncedLyrics) : [];
				setState({
					track: trackTitle,
					artist: trackArtist,
					lines: parsedLines,
					plainLyrics: data.plainLyrics || undefined,
					loading: false,
					error: false,
				});
			} catch {
				if (!controller.signal.aborted) {
					setState({ track: trackTitle, artist: trackArtist, lines: [], loading: false, error: true });
				}
			}
		};

		fetchLyrics();

		return () => {
			controller.abort();
		};
	}, [trackTitle, trackArtist, durationSeconds]);

	// Find the current active line corresponding to playback position
	let activeIndex = -1;
	for (let i = state.lines.length - 1; i >= 0; i--) {
		const line = state.lines[i];
		if (line && line.timeMs <= livePositionMs) {
			activeIndex = i;
			break;
		}
	}
	const currentLine = activeIndex >= 0 ? (state.lines[activeIndex]?.text ?? null) : null;

	return {
		hasLyrics: state.lines.length > 0,
		activeIndex,
		currentLine,
		lines: state.lines,
		loading: state.loading,
	};
}
