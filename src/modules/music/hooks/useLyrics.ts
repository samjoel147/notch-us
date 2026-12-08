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

const MAX_LYRICS_CACHE = 40;
const lyricsCache = new Map<string, { lines: LyricLine[]; plainLyrics?: string }>();

function setCachedLyrics(key: string, value: { lines: LyricLine[]; plainLyrics?: string }) {
	if (lyricsCache.size >= MAX_LYRICS_CACHE) {
		const oldest = lyricsCache.keys().next().value;
		if (oldest !== undefined) lyricsCache.delete(oldest);
	}
	lyricsCache.set(key, value);
}

/**
 * Automatically queries LRCLIB for synchronized (or plain) lyrics of the active track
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
		if (!trackTitle) {
			setState({ track: "", artist: "", lines: [], loading: false, error: false });
			return;
		}

		const cacheKey = `${trackTitle.toLowerCase()}|${trackArtist.toLowerCase()}|${durationSeconds}`;
		const cached = lyricsCache.get(cacheKey);
		if (cached) {
			setState({
				track: trackTitle,
				artist: trackArtist,
				lines: cached.lines,
				plainLyrics: cached.plainLyrics,
				loading: false,
				error: false,
			});
			return;
		}

		const controller = new AbortController();
		setState((prev) => ({ ...prev, loading: true, error: false }));

		const fetchLyrics = async () => {
			try {
				let record: { syncedLyrics?: string; plainLyrics?: string } | null = null;

				if (trackArtist) {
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
					if (res.ok) {
						record = (await res.json()) as { syncedLyrics?: string; plainLyrics?: string };
					}
				}

				if (!record) {
					const searchParams = new URLSearchParams({ track_name: trackTitle });
					if (trackArtist) searchParams.set("artist_name", trackArtist);
					const searchRes = await fetch(`https://lrclib.net/api/search?${searchParams.toString()}`, {
						signal: controller.signal,
					});
					if (searchRes.ok) {
						const list = (await searchRes.json()) as Array<{
							syncedLyrics?: string;
							plainLyrics?: string;
							duration?: number;
						}>;
						if (Array.isArray(list) && list.length > 0) {
							record =
								list.find(
									(item) =>
										Boolean(item.syncedLyrics) &&
										(durationSeconds === 0 || !item.duration || Math.abs(item.duration - durationSeconds) <= 6),
								) ??
								list.find((item) => Boolean(item.syncedLyrics)) ??
								list.find((item) => Boolean(item.plainLyrics)) ??
								null;
						}
					}
				}

				if (controller.signal.aborted) return;

				if (!record) {
					setState({ track: trackTitle, artist: trackArtist, lines: [], loading: false, error: true });
					return;
				}

				const parsedLines = record.syncedLyrics ? parseLrc(record.syncedLyrics) : [];
				const plainLyrics = record.plainLyrics?.trim() || undefined;
				setCachedLyrics(cacheKey, { lines: parsedLines, plainLyrics });
				setState({
					track: trackTitle,
					artist: trackArtist,
					lines: parsedLines,
					plainLyrics,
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
		hasLyrics: state.lines.length > 0 || Boolean(state.plainLyrics),
		hasSyncedLyrics: state.lines.length > 0,
		activeIndex,
		currentLine,
		lines: state.lines,
		plainLyrics: state.plainLyrics,
		loading: state.loading,
		error: state.error,
	};
}
