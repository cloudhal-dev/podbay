// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Turkish, the messages only the parts of the writing window about pictures in the text show
 * (ADR-0044): the lines that say what was left out, and the picture's menu and dialog. One of the
 * parts of `../tr.ts`, which the check of messages reads whole; the app hands it to the runtime
 * when those parts load (`modules/mail/app/lib/picture-words.ts`), so it is not part of the first load (rule
 * D13). A message any other part of the app shows is in one of the other three parts.
 */
export const trPictures: Readonly<Record<string, string>> = {
	"A picture": "Bir resim",
	"A picture from the web was left out: only pictures you paste or choose go in.":
		"Web'den gelen bir resim eklenmedi: yalnızca yapıştırdığınız ya da seçtiğiniz resimler eklenir.",
	"A picture that could not be read was left out.": "Okunamayan bir resim eklenmedi.",
	"Attach it instead": "Bunun yerine dosya olarak ekle",
	Describe: "Açıkla",
	"Describe the picture": "Resmi açıklayın",
	"People who do not see the picture read this instead.":
		"Resmi göremeyenler onun yerine bunu okur.",
	"Pictures that were left out": "Eklenmeyen resimler",
	"Pictures to put in the text": "Metne eklenecek resimler",
	"Text for the picture": "Resmin metni",
	"{name} could not be put into the text. Try again.": "{name} metne eklenemedi. Yeniden deneyin.",
	"{name} was left out: a picture in the text can be 2 MB at most.":
		"{name} eklenmedi: metindeki bir resim en çok 2 MB olabilir.",
	"{name} was left out: only a PNG, JPEG, GIF or WebP picture goes into the text.":
		"{name} eklenmedi: metne yalnızca PNG, JPEG, GIF ya da WebP resmi eklenir.",
	"{name} was left out: the message carries no more files.":
		"{name} eklenmedi: ileti daha fazla dosya taşıyamaz.",
	"{name} was left out: the pictures in the text can be 8 MB together.":
		"{name} eklenmedi: metindeki resimler birlikte en çok 8 MB olabilir.",
	"{name} was not carried over into the text.": "{name} metne aktarılamadı.",
};
