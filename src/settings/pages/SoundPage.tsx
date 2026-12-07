import { Volume2Icon } from "lucide-react";
import { Card, Row } from "../../components/ui/card";
import { Select } from "../../components/ui/form";
import { useT } from "../../core/i18n";
import { readSetting, soundSettings } from "../../core/settings";
import { setAudioDevice, useMusic } from "../../modules/music/hooks/useMusic";
import { Title } from "../components/Heading";
import { SliderRow } from "../components/SliderRow";
import { ToggleRow } from "../components/Toggle";

export function SoundPage({ values }: { values: Record<string, unknown> }) {
	const t = useT();
	const { music } = useMusic();
	const devices = music?.devices ?? [];
	const currentDefault = devices.find((d) => d.isDefault);
	const selectedDevice = currentDefault?.id ?? "default";

	const soundEnabled = readSetting(values, soundSettings.enabled);
	const alertVolume = readSetting(values, soundSettings.volume);

	const handleDeviceChange = (deviceId: string) => {
		if (deviceId === "default") return;
		setAudioDevice(deviceId).catch(() => {});
	};

	return (
		<>
			<Title icon={<Volume2Icon size={20} />}>{t("sound.title") || "Sound & Haptics"}</Title>

			<Card>
				<ToggleRow def={soundSettings.enabled} value={soundEnabled} />
				<SliderRow
					def={soundSettings.volume}
					value={alertVolume}
					min={0}
					max={100}
					step={5}
					unit="%"
					disabled={!soundEnabled}
				/>
			</Card>

			<Card>
				<ToggleRow def={soundSettings.alerts} value={readSetting(values, soundSettings.alerts)} />
				<ToggleRow def={soundSettings.volumeClicks} value={readSetting(values, soundSettings.volumeClicks)} />
				<ToggleRow def={soundSettings.timerChimes} value={readSetting(values, soundSettings.timerChimes)} />
			</Card>

			{devices.length > 0 && (
				<Card>
					<Row
						as="label"
						label={t("sound.outputDevice.label") || "Audio Output Device"}
						desc={
							t("sound.outputDevice.desc") || "Select the default playback device for island notifications and audio."
						}
					>
						<Select
							value={selectedDevice}
							onChange={(e) => handleDeviceChange(e.target.value)}
							disabled={!soundEnabled}
						>
							<option value="default">{t("sound.outputDevice.systemDefault") || "System Default"}</option>
							{devices.map((d) => (
								<option key={d.id} value={d.id}>
									{d.name} {d.isDefault ? " (Active)" : ""}
								</option>
							))}
						</Select>
					</Row>
				</Card>
			)}
		</>
	);
}
