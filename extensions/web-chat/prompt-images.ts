// Validates image prompts arriving from the browser before they reach Pi RPC.
import type { ImageContent } from "@earendil-works/pi-ai";

type ImagePrompt = { text: string; images: ImageContent[] };

export function parseImagePrompt(body: string): ImagePrompt | undefined {
	let value: unknown;
	try {
		value = JSON.parse(body);
	} catch {
		return;
	}
	if (!value || typeof value !== "object" || !("text" in value) || typeof value.text !== "string"
		|| !("images" in value) || !Array.isArray(value.images) || value.images.length === 0) return;
	const images: ImageContent[] = [];
	for (const image of value.images as unknown[]) {
		if (!image || typeof image !== "object" || !("mimeType" in image) || typeof image.mimeType !== "string"
			|| !("data" in image) || typeof image.data !== "string" || !image.data || image.data.length % 4 !== 0
			|| !/^[A-Za-z0-9+/]+={0,2}$/.test(image.data)) return;
		if (!matchesImageType(image.mimeType, image.data)) return;
		images.push({ type: "image", mimeType: image.mimeType, data: image.data });
	}
	return { text: value.text, images };
}

function matchesImageType(mimeType: string, data: string): boolean {
	const header = Buffer.from(data.slice(0, 16), "base64");
	switch (mimeType) {
		case "image/png": return header.subarray(0, 8).toString("hex") === "89504e470d0a1a0a";
		case "image/jpeg": return header.subarray(0, 3).toString("hex") === "ffd8ff";
		case "image/gif": return /^GIF8[79]a$/.test(header.toString("ascii", 0, 6));
		case "image/webp": return header.toString("ascii", 0, 4) === "RIFF" && header.toString("ascii", 8, 12) === "WEBP";
		default: return false;
	}
}
