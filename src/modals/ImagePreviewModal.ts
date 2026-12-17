import { App, Modal } from "obsidian";

export class ImagePreviewModal extends Modal {
	imageUrl: string;

	constructor(app: App, imageUrl: string) {
		super(app);
		this.imageUrl = imageUrl;
	}

	onOpen() {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.addClass("image-preview-modal");

		// Remove default padding to allow image to maximize space if needed,
		// or keep it but ensure image fits.
		// Usually modals have padding. Let's center the image.

		const container = contentEl.createDiv({
			cls: "image-preview-container",
		});

		container.createEl("img", {
			attr: {
				src: this.imageUrl,
			},
		});
	}

	onClose() {
		const { contentEl } = this;
		contentEl.empty();
	}
}
