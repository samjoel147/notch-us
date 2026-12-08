import { useCallback, useEffect, useRef, useState } from "react";
import { playSoundEffect } from "../../core/sound";
import {
	computeNextPhase,
	type DailyRounds,
	loadSavedRounds,
	MINUTE_MS as MINUTE,
	type PhaseState,
	pauseAllPhases,
	saveRounds,
	todayKey,
} from "./timer";
import type { PomodoroPhase, PomodoroTimer } from "./types";

export function usePomodoroTimer(
	workMinutes: number,
	breakMinutes: number,
	longBreakMinutes: number,
	roundsBeforeLong: number,
	autoBreak: boolean,
	autoWork: boolean,
	soundChime: boolean,
	enabled: boolean,
) {
	const getDuration = useCallback(
		(targetPhase: PomodoroPhase): number => {
			if (targetPhase === "work") return workMinutes * MINUTE;
			if (targetPhase === "longBreak") return longBreakMinutes * MINUTE;
			return breakMinutes * MINUTE;
		},
		[workMinutes, breakMinutes, longBreakMinutes],
	);

	const [phase, setPhase] = useState<PomodoroPhase>("work");
	const [dailyRounds, setDailyRounds] = useState<DailyRounds>(loadSavedRounds);
	const today = todayKey();
	const rounds = dailyRounds.date === today ? dailyRounds.rounds : 0;

	// Reset rounds automatically if midnight passes while app remains running.
	useEffect(() => {
		const syncDay = () => {
			const cur = todayKey();
			setDailyRounds((prev) => (prev.date === cur ? prev : { date: cur, rounds: 0 }));
		};
		const id = window.setInterval(syncDay, 30_000);
		return () => window.clearInterval(id);
	}, []);

	// Pause active phase when module is disabled so re-enabling does not trigger stale completion.
	useEffect(() => {
		if (enabled) return;
		setPhaseStates((prev) => pauseAllPhases(prev));
	}, [enabled]);

	// Multi-phase state store: preserves exact remaining & total times independently across phase switches
	const [phaseStates, setPhaseStates] = useState<Record<PomodoroPhase, PhaseState>>(() => ({
		work: {
			remaining: workMinutes * MINUTE,
			total: workMinutes * MINUTE,
			endsAt: null,
			running: false,
			done: false,
			doneAt: null,
		},
		break: {
			remaining: breakMinutes * MINUTE,
			total: breakMinutes * MINUTE,
			endsAt: null,
			running: false,
			done: false,
			doneAt: null,
		},
		longBreak: {
			remaining: longBreakMinutes * MINUTE,
			total: longBreakMinutes * MINUTE,
			endsAt: null,
			running: false,
			done: false,
			doneAt: null,
		},
	}));

	const activeState = phaseStates[phase];
	const { remaining, total, endsAt, running, done, doneAt } = activeState;

	const timerRef = useRef<number | undefined>(undefined);

	// Sync duration changes if a phase is unstarted and untouched
	useEffect(() => {
		setPhaseStates((prev) => {
			let changed = false;
			const next = { ...prev };
			const durations: Record<PomodoroPhase, number> = {
				work: workMinutes * MINUTE,
				break: breakMinutes * MINUTE,
				longBreak: longBreakMinutes * MINUTE,
			};

			for (const p of ["work", "break", "longBreak"] as const) {
				const current = prev[p];
				const defaultDur = durations[p];
				if (
					!current.running &&
					current.endsAt === null &&
					current.remaining === current.total &&
					current.total !== defaultDur
				) {
					next[p] = {
						...current,
						total: defaultDur,
						remaining: defaultDur,
					};
					changed = true;
				}
			}

			return changed ? next : prev;
		});
	}, [workMinutes, breakMinutes, longBreakMinutes]);

	// Timer countdown loop for active phase
	useEffect(() => {
		if (!running || !endsAt || !enabled) {
			window.clearInterval(timerRef.current);
			return;
		}

		const checkTick = () => {
			const left = Math.max(0, endsAt - Date.now());

			if (left <= 0) {
				window.clearInterval(timerRef.current);
				if (soundChime) playSoundEffect("chime");

				const isWork = phase === "work";
				const curDay = todayKey();
				const { nextPhase, nextRounds, resetDay } = computeNextPhase(phase, dailyRounds, roundsBeforeLong, curDay);
				if (isWork) {
					setDailyRounds({ date: curDay, rounds: nextRounds });
					saveRounds(curDay, nextRounds);
				} else if (resetDay) {
					setDailyRounds({ date: curDay, rounds: 0 });
				}

				const nextDuration = getDuration(nextPhase);
				const willAutoRun = isWork ? autoBreak : autoWork;

				setPhase(nextPhase);
				setPhaseStates((prev) => {
					const curDur = getDuration(phase);
					return {
						...prev,
						[phase]: {
							...prev[phase],
							remaining: curDur,
							total: curDur,
							endsAt: null,
							running: false,
							done: false,
						},
						[nextPhase]: {
							...prev[nextPhase],
							remaining: nextDuration,
							total: nextDuration,
							endsAt: willAutoRun ? Date.now() + nextDuration : null,
							running: willAutoRun,
							done: !willAutoRun,
							doneAt: Date.now(),
						},
					};
				});
			} else {
				setPhaseStates((prev) => ({
					...prev,
					[phase]: {
						...prev[phase],
						remaining: left,
					},
				}));
			}
		};

		checkTick();
		timerRef.current = window.setInterval(checkTick, 500);

		return () => window.clearInterval(timerRef.current);
	}, [running, endsAt, enabled, soundChime, phase, dailyRounds, roundsBeforeLong, autoBreak, autoWork, getDuration]);

	const start = useCallback(() => {
		setPhaseStates((prev) => {
			const current = prev[phase];
			const rem = current.remaining <= 0 ? current.total : current.remaining;
			return {
				...prev,
				[phase]: {
					...current,
					remaining: rem,
					endsAt: Date.now() + rem,
					running: true,
					done: false,
				},
			};
		});
	}, [phase]);

	const pause = useCallback(() => {
		setPhaseStates((prev) => {
			const current = prev[phase];
			const rem = current.endsAt ? Math.max(0, current.endsAt - Date.now()) : current.remaining;
			return {
				...prev,
				[phase]: {
					...current,
					remaining: rem,
					endsAt: null,
					running: false,
				},
			};
		});
	}, [phase]);

	const toggle = useCallback(() => {
		if (running) {
			pause();
		} else {
			start();
		}
	}, [running, pause, start]);

	const reset = useCallback(() => {
		const dur = getDuration(phase);
		setPhaseStates((prev) => ({
			...prev,
			[phase]: {
				remaining: dur,
				total: dur,
				endsAt: null,
				running: false,
				done: false,
				doneAt: null,
			},
		}));
	}, [getDuration, phase]);

	const skip = useCallback(() => {
		const isWork = phase === "work";
		const curDay = todayKey();
		const { nextPhase, nextRounds, resetDay } = computeNextPhase(phase, dailyRounds, roundsBeforeLong, curDay);
		if (isWork) {
			setDailyRounds({ date: curDay, rounds: nextRounds });
			saveRounds(curDay, nextRounds);
		} else if (resetDay) {
			setDailyRounds({ date: curDay, rounds: 0 });
		}
		const dur = getDuration(nextPhase);

		setPhase(nextPhase);
		setPhaseStates((prev) => {
			const currentDur = getDuration(phase);
			return {
				...prev,
				[phase]: {
					...prev[phase],
					remaining: currentDur,
					total: currentDur,
					endsAt: null,
					running: false,
					done: false,
					doneAt: null,
				},
				[nextPhase]: {
					...prev[nextPhase],
					remaining: dur,
					total: dur,
					endsAt: null,
					running: false,
					done: false,
					doneAt: null,
				},
			};
		});
	}, [phase, dailyRounds, roundsBeforeLong, getDuration]);

	const selectPhase = useCallback(
		(newPhase: PomodoroPhase) => {
			if (newPhase === phase) return;

			setPhaseStates((prev) => {
				const current = prev[phase];
				if (!current.running) return prev;
				const rem = current.endsAt ? Math.max(0, current.endsAt - Date.now()) : current.remaining;
				return {
					...prev,
					[phase]: {
						...current,
						remaining: rem,
						endsAt: null,
						running: false,
					},
				};
			});

			setPhase(newPhase);
		},
		[phase],
	);

	const setCustomDuration = useCallback(
		(minutes: number) => {
			const dur = Math.max(1, minutes) * MINUTE;
			setPhaseStates((prev) => {
				const current = prev[phase];
				return {
					...prev,
					[phase]: {
						...current,
						total: dur,
						remaining: dur,
						endsAt: current.running ? Date.now() + dur : null,
						done: false,
					},
				};
			});
		},
		[phase],
	);

	const timer: PomodoroTimer = {
		phase,
		running,
		endsAt,
		remaining,
		total,
		rounds,
		done,
		doneAt,
	};

	return {
		timer,
		start,
		pause,
		toggle,
		reset,
		skip,
		selectPhase,
		setCustomDuration,
	};
}
