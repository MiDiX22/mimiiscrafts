import { posix } from 'node:path';
import { parse, stringify } from 'yaml';
import { youtubePattern } from '../youtube';
import { BLOB_URL, deleteImages } from './blob';
import { commitChanges, listFiles, readBlob, type FileChange } from './github';

export const PROJECTS_DIR = 'src/content/projects';

/**
 * src: el valor que hi ha al fitxer .md (una adreça de Vercel Blob, o un camí com ./media/foto.jpg).
 * preview: on la pot carregar el panell (buit si la foto no s'ha trobat al repositori).
 */
export type AdminImage = { src: string; preview: string };

export type AdminProject = {
	slug: string;
	titol: string;
	descripcio: string;
	tag: string;
	youtube: string;
	esborrany: boolean;
	imatges: AdminImage[];
};

type StoredProject = AdminProject & { body: string };

export type ProjectInput = {
	slug?: string;
	titol: string;
	descripcio: string;
	tag: string;
	youtube: string;
	imatges: string[];
	publicar: boolean;
};

export const slugify = (value: string) =>
	value
		.normalize('NFD')
		.replace(/\p{M}/gu, '')
		.toLowerCase()
		.replace(/l·l/g, 'll')
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 60) || 'projecte';

const isProjectFile = (path: string) => {
	const name = path.slice(PROJECTS_DIR.length + 1);
	return !name.includes('/') && name.endsWith('.md') && !name.startsWith('_');
};

const splitFrontmatter = (source: string) => {
	const match = source.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
	if (!match) return { data: {} as Record<string, unknown>, body: source };
	return { data: (parse(match[1]) ?? {}) as Record<string, unknown>, body: match[2] };
};

const readProjects = async (): Promise<StoredProject[]> => {
	const files = await listFiles(PROJECTS_DIR);
	const shaByPath = new Map(files.map((entry) => [entry.path, entry.sha]));

	const projects = await Promise.all(
		files
			.filter((entry) => isProjectFile(entry.path))
			.map(async (entry): Promise<StoredProject> => {
				const { data, body } = splitFrontmatter((await readBlob(entry.sha)).toString('utf8'));
				const imatges = Array.isArray(data.imatges) ? data.imatges.map(String) : [];
				return {
					slug: entry.path.slice(PROJECTS_DIR.length + 1).replace(/\.md$/, ''),
					titol: String(data.titol ?? ''),
					descripcio: String(data.descripcio ?? '').trimEnd(),
					tag: String(data.tag ?? ''),
					youtube: String(data.youtube ?? ''),
					esborrany: data.esborrany === true,
					body,
					imatges: imatges.map((src): AdminImage => {
						if (BLOB_URL.test(src)) return { src, preview: src };
						// Les fotos del repositori es mostren a través del panell. Si no es troba, es manté igualment.
						const sha = shaByPath.get(posix.join(PROJECTS_DIR, src));
						const ext = src.split('.').pop()!.toLowerCase();
						return { src, preview: sha ? `/api/admin/image?sha=${sha}&ext=${ext}` : '' };
					}),
				};
			})
	);

	return projects.sort((a, b) => a.titol.localeCompare(b.titol, 'ca'));
};

/** Llegeix tots els projectes (esborranys i publicats) directament de GitHub. */
export const listProjects = async (): Promise<AdminProject[]> =>
	(await readProjects()).map(({ body: _body, ...project }) => project);

export class ValidationError extends Error {}

const validate = (input: ProjectInput) => {
	const titol = String(input.titol ?? '').trim();
	const descripcio = String(input.descripcio ?? '').trim();
	const tag = String(input.tag ?? '').trim().toLowerCase();
	const youtube = String(input.youtube ?? '').trim();
	const imatges = Array.isArray(input.imatges) ? input.imatges : [];

	if (!titol) throw new ValidationError('Posa-li un títol.');
	if (youtube && !youtubePattern.test(youtube))
		throw new ValidationError('L’enllaç de YouTube no és vàlid.');
	if (input.publicar) {
		if (!descripcio) throw new ValidationError('Per publicar cal una descripció.');
		if (!tag) throw new ValidationError('Per publicar cal una etiqueta.');
		if (imatges.length === 0) throw new ValidationError('Per publicar cal almenys una imatge.');
	}
	if (imatges.some((src) => typeof src !== 'string'))
		throw new ValidationError('Hi ha una imatge que no és vàlida.');
	return { titol, descripcio, tag, youtube, imatges };
};

/** Fotos de Blob que ja no surten a cap projecte, i que per tant es poden esborrar. */
const unusedBlobImages = (urls: string[], projects: { imatges: AdminImage[] }[]) => {
	const used = new Set(projects.flatMap((project) => project.imatges.map((image) => image.src)));
	return urls.filter((url) => BLOB_URL.test(url) && !used.has(url));
};

/** Crea o actualitza un projecte amb un sol commit. Retorna el slug (nom del fitxer). */
export const saveProject = async (input: ProjectInput) => {
	const data = validate(input);
	const existing = await readProjects();
	const previous = input.slug ? existing.find((project) => project.slug === input.slug) : undefined;
	if (input.slug && !previous) throw new ValidationError('Aquest projecte ja no existeix.');

	let slug = previous?.slug;
	if (!slug) {
		const base = slugify(data.titol);
		const taken = new Set(existing.map((project) => project.slug));
		slug = base;
		for (let n = 2; taken.has(slug); n += 1) slug = `${base}-${n}`;
	}

	const previousImages = previous?.imatges.map((image) => image.src) ?? [];
	// Les fotos noves han de ser de Blob. Les del repositori només es poden mantenir si ja hi eren.
	for (const src of data.imatges) {
		if (!BLOB_URL.test(src) && !previousImages.includes(src))
			throw new ValidationError('Hi ha una imatge que no és vàlida.');
	}

	const frontmatter: Record<string, unknown> = {
		titol: data.titol,
		descripcio: data.descripcio,
		tag: data.tag,
		imatges: data.imatges,
	};
	if (data.youtube) frontmatter.youtube = data.youtube;
	if (!input.publicar) frontmatter.esborrany = true;

	// Es conserva el text que hi hagués sota la capçalera del fitxer.
	const body = previous?.body.trim() ? `\n${previous.body.replace(/^\n+/, '')}` : '';
	const changes: FileChange[] = [
		{
			path: `${PROJECTS_DIR}/${slug}.md`,
			content: `---\n${stringify(frontmatter, { lineWidth: 0 })}---\n${body}`,
		},
	];

	const action = input.publicar ? 'Publica' : 'Desa l’esborrany';
	await commitChanges(`${action}: ${data.titol}\n\nFet des del panell /admin.`, changes);

	// Les fotos del repositori que es treuen es deixen on són: poden ser d'altres projectes.
	const others = existing.filter((project) => project.slug !== slug);
	const removed = previousImages.filter((src) => !data.imatges.includes(src));
	await deleteImages(unusedBlobImages(removed, [...others, { imatges: data.imatges.map((src) => ({ src, preview: '' })) }]));
	return slug;
};

export const deleteProject = async (slug: string) => {
	const projects = await readProjects();
	const project = projects.find((item) => item.slug === slug);
	if (!project) throw new ValidationError('Aquest projecte ja no existeix.');
	await commitChanges(`Esborra: ${project.titol}\n\nFet des del panell /admin.`, [
		{ path: `${PROJECTS_DIR}/${slug}.md`, delete: true },
	]);
	const others = projects.filter((item) => item.slug !== slug);
	await deleteImages(unusedBlobImages(project.imatges.map((image) => image.src), others));
};

/** Esborra fotos pujades que no s'han arribat a desar en cap projecte. */
export const discardUploads = async (urls: string[]) => {
	await deleteImages(unusedBlobImages(urls, await readProjects()));
};
