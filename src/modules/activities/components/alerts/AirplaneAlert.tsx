import { PlaneIcon } from "lucide-react";
import { motion } from "motion/react";
import { cn } from "../../../../core/cn";
import { useT } from "../../../../core/i18n";
import type { Activity } from "../../types";

function isAirplaneActive(a: Activity): boolean {
	if (a.icon === "plane_off" || a.id.endsWith(".off")) return false;
	if (a.icon === "plane" || a.id.endsWith(".on")) return true;
	return !a.title?.toLowerCase().includes("off") && !a.subtitle?.toLowerCase().includes("off");
}

export function AirplaneAlertLeft({ activity: a }: { activity: Activity }) {
	const t = useT();
	const isActive = isAirplaneActive(a);

	return (
		<div className="flex items-center gap-2.5 min-w-0">
			<div className="relative flex-none">
				{isActive && (
					<motion.div
						className="absolute inset-0 rounded-full bg-[#FF9F0A]/20"
						initial={{ scale: 0.8 }}
						animate={{ scale: [0.8, 1.4, 0.8], opacity: [0.8, 0, 0.8] }}
						transition={{ repeat: Infinity, duration: 2.2, ease: "easeInOut" }}
					/>
				)}
				<motion.div
					className={cn(
						"relative grid size-7 place-items-center rounded-full shadow-sm",
						isActive ? "bg-[#FF9F0A]/20 text-[#FF9F0A]" : "bg-white/10 text-text-dim",
					)}
					initial={{ x: -6, opacity: 0.6 }}
					animate={{ x: 0, opacity: 1 }}
					transition={{ type: "spring", stiffness: 420, damping: 25 }}
				>
					<motion.div
						animate={{ y: isActive ? [-1, 1, -1] : 0 }}
						transition={{ repeat: Infinity, duration: 1.8, ease: "easeInOut" }}
					>
						<PlaneIcon size={14} className="stroke-[2.2] -rotate-45" />
					</motion.div>
				</motion.div>
			</div>

			<div className="flex min-w-0 flex-col leading-tight">
				<span className="truncate text-[12.5px] font-[650] text-text">
					{a.title || t(isActive ? "system.airplane.on" : "system.airplane.off")}
				</span>
			</div>
		</div>
	);
}

export function AirplaneAlertRight({ activity: a }: { activity: Activity }) {
	const isActive = isAirplaneActive(a);

	return (
		<div className="flex items-center flex-none pl-2">
			<span
				className={cn(
					"size-2.5 rounded-full border",
					isActive
						? "bg-[#FF9F0A] border-[#FF9F0A]/60 shadow-[0_0_8px_rgba(255,159,10,0.6)]"
						: "bg-white/15 border-white/25",
				)}
			/>
		</div>
	);
}

export function AirplaneAlert({ activity: a }: { activity: Activity }) {
	return (
		<div className="flex h-full w-full items-center justify-between px-3 select-none gap-3">
			<AirplaneAlertLeft activity={a} />
			<AirplaneAlertRight activity={a} />
		</div>
	);
}
