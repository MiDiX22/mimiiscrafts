import { del, put } from '@vercel/blob';
import { BLOB_READ_WRITE_TOKEN, BLOB_STORE_ID } from 'astro:env/server';

export const BLOB_URL = /^https:\/\/[\w-]+\.public\.blob\.vercel-storage\.com\/[\w./-]+$/;

// Quan connectes un Blob Store, Vercel posa BLOB_STORE_ID i la llibreria s'autentica sola (OIDC).
// Les botigues antigues fan servir BLOB_READ_WRITE_TOKEN. Funciona amb qualsevol de les dues.
export const blobConfigured = () => Boolean(BLOB_READ_WRITE_TOKEN || BLOB_STORE_ID);

const auth = () => {
	if (!blobConfigured())
		throw new Error('Falta connectar un Blob Store al projecte de Vercel (Storage → Blob).');
	return BLOB_READ_WRITE_TOKEN ? { token: BLOB_READ_WRITE_TOKEN } : { storeId: BLOB_STORE_ID };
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
		...auth(),
	});
	return result.url;
};

/** Esborra fotos de Vercel Blob. Si falla, no es para res: només queda una foto sense fer servir. */
export const deleteImages = async (urls: string[]) => {
	const list = urls.filter((url) => BLOB_URL.test(url));
	if (list.length === 0 || !blobConfigured()) return;
	try {
		await del(list, auth());
	} catch (error) {
		console.error('No s’han pogut esborrar fotos de Vercel Blob', error);
	}
};
