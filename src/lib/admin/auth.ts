import { createHash, createHmac, scrypt, timingSafeEqual } from 'node:crypto';
import type { APIContext, AstroGlobal } from 'astro';
import { GITHUB_TOKEN } from 'astro:env/server';
import { ADMIN_PASSWORD_HASH, ADMIN_PASSWORD_SALT, ADMIN_USER } from './credentials';

export const SESSION_COOKIE = 'mimi_admin';
const SESSION_DAYS = 14;

const sha256 = (value: string) => createHash('sha256').update(value).digest();

// Comparació de temps constant: es comparen els hash perquè tinguin la mateixa mida.
const safeEqual = (a: string, b: string) => timingSafeEqual(sha256(a), sha256(b));

// Les sessions se signen amb el GITHUB_TOKEN, que és secret (el hash de la contrasenya és al codi i és públic).
// Sense token no es pot iniciar la sessió. Si es canvia la contrasenya o el token, totes les sessions caduquen.
export const sessionsAvailable = () => Boolean(GITHUB_TOKEN);

const signingKey = () => sha256(`mimi-admin:${ADMIN_PASSWORD_HASH}:${GITHUB_TOKEN}`);

const hashPassword = (password: string) =>
	new Promise<Buffer>((resolve, reject) =>
		scrypt(password, ADMIN_PASSWORD_SALT, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (error, key) =>
			error ? reject(error) : resolve(key)
		)
	);

const sign = (payload: string) =>
	createHmac('sha256', signingKey()).update(payload).digest('base64url');

export const checkCredentials = async (user: string, password: string) => {
	// Les dues comprovacions s'executen sempre, per no revelar quina ha fallat.
	const userOk = safeEqual(user.trim().toLowerCase(), ADMIN_USER);
	const passwordOk = timingSafeEqual(await hashPassword(password), Buffer.from(ADMIN_PASSWORD_HASH, 'hex'));
	return userOk && passwordOk;
};

export const createSessionValue = () => {
	const expires = Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000;
	const payload = String(expires);
	return { value: `${payload}.${sign(payload)}`, expires: new Date(expires) };
};

const isValidSession = (value: string | undefined) => {
	if (!value || !sessionsAvailable()) return false;
	const [payload, signature] = value.split('.');
	if (!payload || !signature) return false;
	if (!safeEqual(signature, sign(payload))) return false;
	return Number(payload) > Date.now();
};

export const isLoggedIn = (context: APIContext | AstroGlobal) =>
	isValidSession(context.cookies.get(SESSION_COOKIE)?.value);

export const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), {
		status,
		headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
	});

export const unauthorized = () => json({ error: 'Has de tornar a iniciar la sessió.' }, 401);
