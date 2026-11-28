import { del, put } from '@vercel/blob';
import { BLOB_READ_WRITE_TOKEN } from 'astro:env/server';

export const BLOB_URL = /^https:\/\/[\w-]+\.public\.blob\.vercel-storage\.com\/[\w./-]+$/;

export const blobConfigured = () => Boolean(BLOB_READ_WRITE_TOKEN);

const token = () => {
	if (!BLOB_READ_WRITE_TOKEN)
		throw new Error('Falta connectar un Blob Store al projecte de Vercel (BLOB_READ_WRITE_TOKEN).');
	return BLOB_READ_WRITE_TOKEN;
};

const TYPES: Record<string, string> = {
	jpg: 'image/jpeg',
	png: 'image/png',
	webp: 'image/webp',
	gif: 'image/gif',
};

/** Puja una foto a Vercel Blob i en retorna l'adreça pública. */
export const uploadImage = async (bytes: Buffer, ext: string) => {
	const result = await put(`projectes/foto.${ext}`, bytes, {
		access: 'public',
		addRandomSuffix: true,
		contentType: TYPES[ext],
		cacheControlMaxAge: 60 * 60 * 24 * 365,
		token: token(),
	});
	return result.url;
};

/** Esborra fotos de Vercel Blob. Si falla, no es para res: només queda una foto sense fer servir. */
export const deleteImages = async (urls: string[]) => {
	const list = urls.filter((url) => BLOB_URL.test(url));
	if (list.length === 0 || !BLOB_READ_WRITE_TOKEN) return;
	try {
		await del(list, { token: BLOB_READ_WRITE_TOKEN });
	} catch (error) {
		console.error('No s’han pogut esborrar fotos de Vercel Blob', error);
	}
};
