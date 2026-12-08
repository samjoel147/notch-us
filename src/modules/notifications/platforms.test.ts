import { describe, expect, test } from "bun:test";
import { identifyPlatform, PLATFORMS, parseNotification } from "./platforms";

describe("notifications platforms", () => {
	test("identifies email clients (Outlook, Mail, Thunderbird) with quick reply support", () => {
		expect(identifyPlatform("Microsoft Outlook", "olk.exe").id).toBe("outlook");
		expect(identifyPlatform("Outlook", "").id).toBe("outlook");
		expect(
			identifyPlatform("Mail", "microsoft.windowscommunicationsapps_8wekyb3d8bbwe!microsoft.windowslive.mail").id,
		).toBe("mail");
		expect(identifyPlatform("Mozilla Thunderbird", "thunderbird.exe").id).toBe("thunderbird");
		expect(PLATFORMS.outlook.canQuickReply).toBe(true);
		expect(PLATFORMS.mail.canQuickReply).toBe(true);
		expect(PLATFORMS.thunderbird.canQuickReply).toBe(true);
	});

	test("generic fallback disables quick reply so arbitrary system toasts do not show reply composer", () => {
		expect(PLATFORMS.generic.canQuickReply).toBe(false);
		const unknown = identifyPlatform("Windows Security", "Windows.Defender");
		expect(unknown.id).toBe("generic");
		expect(unknown.canQuickReply).toBe(false);
		expect(unknown.name).toBe("Windows Security");
	});

	test("parses WhatsApp group messages and Teams channel headers cleanly", () => {
		const wa = parseNotification("WhatsApp", "WhatsApp", "Dev Team", "Alice: Ship it!");
		expect(wa.platform.id).toBe("whatsapp");
		expect(wa.sender).toBe("Alice");
		expect(wa.chatTitle).toBe("Dev Team");
		expect(wa.content).toBe("Ship it!");
		expect(wa.isDirect).toBe(false);

		const teams = parseNotification("Microsoft Teams", "msteams", "Engineering > Bob", "Review ready");
		expect(teams.platform.id).toBe("teams");
		expect(teams.chatTitle).toBe("Engineering");
		expect(teams.sender).toBe("Bob");
		expect(teams.isDirect).toBe(false);
	});
});
