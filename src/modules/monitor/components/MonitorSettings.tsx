import { readSetting, useSettings } from "../../../core/settings";
import { SliderRow } from "../../../settings/components/SliderRow";
import { systemMonitorSettings } from "../settings";

export function MonitorSettings() {
	const values = useSettings();
	const alertsEnabled = readSetting(values, systemMonitorSettings.alerts);

	return (
		<>
			<SliderRow
				def={systemMonitorSettings.cpuThreshold}
				value={readSetting(values, systemMonitorSettings.cpuThreshold)}
				min={50}
				max={99}
				step={1}
				unit="%"
				disabled={!alertsEnabled}
			/>
			<SliderRow
				def={systemMonitorSettings.ramThreshold}
				value={readSetting(values, systemMonitorSettings.ramThreshold)}
				min={50}
				max={99}
				step={1}
				unit="%"
				disabled={!alertsEnabled}
			/>
			<SliderRow
				def={systemMonitorSettings.pollRate}
				value={readSetting(values, systemMonitorSettings.pollRate)}
				min={1}
				max={5}
				step={1}
				unit="s"
			/>
		</>
	);
}
