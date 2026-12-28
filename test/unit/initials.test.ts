/** The letters a person's picture shows (`apps/podbay/app/lib/initials.ts`). */
import { describe, expect, it } from "vitest";
import { initials } from "../../apps/podbay/app/lib/initials.ts";

describe("a person's initials", () => {
	it("are the first letters of the first and the last word, in upper case", () => {
		expect(initials("Ada Lovelace", "en")).toBe("AL");
		expect(initials("  ada  king  lovelace ", "en")).toBe("AL");
		expect(initials("grace", "en")).toBe("G");
		expect(initials("Jean-Luc", "en")).toBe("JL");
	});

	it("follow the language's own upper case", () => {
		expect(initials("ipek ışık", "tr")).toBe("İI");
		expect(initials("ipek", "en")).toBe("I");
	});

	it("keep a character whole, and pass over a word that begins with none", () => {
		expect(initials("E\u0301mile Zola", "en")).toBe("E\u0301Z");
		expect(initials("𝒜da (Countess) 🌸", "en")).toBe("𝒜");
		expect(initials("山田 太郎", "en")).toBe("山太");
		expect(initials("🌸 (x)", "en")).toBe("🌸");
	});
});
