import { useEffect, useRef } from "react";
import { draggingFiles } from "../../core/island";
import { behaviorSettings, getSettings, readSetting } from "../../core/settings";
import { useFileDrop } from "../../core/useFileDrop";
import type { IslandController } from "../../core/useIslandController";
import { attachFiles } from "../../modules/ask/store";
import { addToShelf } from "../../modules/shelf/actions";

const DRAG_LEAVE_GRACE_MS = 600;

/**
 * Files dragged over the island: the shelf opens to take them, unless "Ask
 * Claude" is open (then they become attachments). Drag-hold interaction
 * ensures smooth expansion without accidental collapse if pointer jitters.
 */
export function useIslandFileDrop(ctl: IslandController) {
	const live = useRef(ctl);
	live.current = ctl;
	const leaveTimer = useRef<number | undefined>(undefined);
	const asking = () => live.current.mode === "expanded" && live.current.tab === "ask";
	const hasShelf = () => live.current.entries.some((e) => e.module.id === "shelf");
	const openedByDrag = useRef(false);

	useEffect(() => () => window.clearTimeout(leaveTimer.current), []);

	useFileDrop({
		onEnter: () => {
			window.clearTimeout(leaveTimer.current);
			draggingFiles.set(true);
			ctl.keepOpen(true, "files");
			if (asking()) {
				openedByDrag.current = false;
				ctl.expand();
			} else if (hasShelf()) {
				openedByDrag.current = live.current.mode !== "expanded";
				ctl.expand("shelf");
			}
		},
		onLeave: () => {
			window.clearTimeout(leaveTimer.current);
			// Drag-hold grace delay: prevents accidental collapse when dragging over borders or child elements
			leaveTimer.current = window.setTimeout(() => {
				draggingFiles.set(false);
				ctl.keepOpen(false, "files");
				if (openedByDrag.current && readSetting(getSettings(), behaviorSettings.closeOn) !== "leave") {
					openedByDrag.current = false;
					ctl.collapse();
				}
			}, DRAG_LEAVE_GRACE_MS);
		},
		onDrop: (paths) => {
			window.clearTimeout(leaveTimer.current);
			draggingFiles.set(false);
			const toAsk = asking();
			const wasOpenedByDrag = openedByDrag.current;
			openedByDrag.current = false;
			ctl.keepOpen(false, "files");
			if (toAsk) {
				attachFiles(paths);
			} else if (hasShelf()) {
				addToShelf(paths);
				if (wasOpenedByDrag) ctl.peek("shelf");
			}
		},
	});
}
