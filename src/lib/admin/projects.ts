import { parse, stringify } from 'yaml';
import { youtubePattern } from '../youtube';
import { BLOB_URL, deleteImages } from './blob';
import { commitChanges, listDirectory, readBlob, type FileChange } from './github';

export const PROJECTS_DIR = 'src/content/projects';
export const MEDIA_DIR = `${PROJECTS_DIR}/media`;

/**
 * src: el valor que hi ha al fitxer .md (una adreça de Vercel Blob o ./media/... per a les fotos antigues).
 * preview: on la pot carregar el panell.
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

const isProjectFile = (name: string) => name.endsWith('.md') && !name.startsWith('_');

const splitFrontmatter = (source: string) => {
	const match = source.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
	if (!match) return { data: {} as Record<string, unknown>, body: source };
	return { data: (parse(match[1]) ?? {}) as Record<string, unknown>, body: match[2] };
};

const toRepoPath = (relative: string) => `${PROJECTS_DIR}/${relative.replace(/^\.\//, '')}`;

/** Llegeix tots els projectes (esborranys i publicats) directament de GitHub. */
export const listProjects = async (): Promise<AdminProject[]> => {
	const [files, media] = await Promise.all([listDirectory(PROJECTS_DIR), listDirectory(MEDIA_DIR)]);
	const mediaSha = new Map(media.map((entry) => [entry.path, entry.sha]));

	const projects = await Promise.all(
		files
			.filter((entry) => isProjectFile(entry.path.split('/').pop()!))
			.map(async (entry) => {
				const { data } = splitFrontmatter((await readBlob(entry.sha)).toString('utf8'));
				const imatges = Array.isArray(data.imatges) ? data.imatges.map(String) : [];
				return {
					slug: entry.path.split('/').pop()!.replace(/\.md$/, ''),
					titol: String(data.titol ?? ''),
					descripcio: String(data.descripcio ?? '').trimEnd(),
					tag: String(data.tag ?? ''),
					youtube: String(data.youtube ?? ''),
					esborrany: data.esborrany === true,
					imatges: imatges.flatMap((src): AdminImage[] => {
						if (BLOB_URL.test(src)) return [{ src, preview: src }];
						const sha = mediaSha.get(toRepoPath(src));
						if (!sha) return [];
						const ext = src.split('.').pop()!.toLowerCase();
						return [{ src, preview: `/api/admin/image?sha=${sha}&ext=${ext}` }];
					}),
				} satisfies AdminProject;
			})
	);

	return projects.sort((a, b) => a.titol.localeCompare(b.titol, 'ca'));
};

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
	for (const src of imatges) {
		if (typeof src !== 'string' || (!BLOB_URL.test(src) && !/^\.\/media\/[\w.-]+$/.test(src)))
			throw new ValidationError('Hi ha una imatge que no és vàlida.');
	}
	return { titol, descripcio, tag, youtube, imatges };
};

/** Crea o actualitza un projecte amb un sol commit. Retorna el slug (nom del fitxer). */
export const saveProject = async (input: ProjectInput) => {
	const data = validate(input);
	const existing = await listProjects();
	const previous = input.slug ? existing.find((project) => project.slug === input.slug) : undefined;
	if (input.slug && !previous) throw new ValidationError('Aquest projecte ja no existeix.');

	let slug = previous?.slug;
	if (!slug) {
		const base = slugify(data.titol);
		const taken = new Set(existing.map((project) => project.slug));
		slug = base;
		for (let n = 2; taken.has(slug); n += 1) slug = `${base}-${n}`;
	}

	const changes: FileChange[] = [];
	const previousImages = previous?.imatges.map((image) => image.src) ?? [];
	// Una foto antiga (./media/...) només es pot mantenir si ja era d'aquest projecte.
	for (const src of data.imatges) {
		if (!BLOB_URL.test(src) && !previousImages.includes(src))
			throw new ValidationError('Hi ha una imatge que no és vàlida.');
	}
	const removed = previousImages.filter((src) => !data.imatges.includes(src));
	for (const src of removed) {
		const path = toRepoPath(src);
		if (!BLOB_URL.test(src) && ownsImage(slug, path)) changes.push({ path, delete: true });
	}

	const frontmatter: Record<string, unknown> = {
		titol: data.titol,
		descripcio: data.descripcio,
		tag: data.tag,
		imatges: data.imatges,
	};
	if (data.youtube) frontmatter.youtube = data.youtube;
	if (!input.publicar) frontmatter.esborrany = true;

	changes.push({
		path: `${PROJECTS_DIR}/${slug}.md`,
		content: `---\n${stringify(frontmatter, { lineWidth: 0 })}---\n`,
	});

	const action = input.publicar ? 'Publica' : 'Desa l’esborrany';
	await commitChanges(`${action}: ${data.titol}\n\nFet des del panell /admin.`, changes);
	await deleteImages(removed);
	return slug;
};

const ownsImage = (slug: string, path: string) =>
	path.startsWith(`${MEDIA_DIR}/${slug}-`) &&
	/^[a-z0-9]+-\d+\.\w+$/.test(path.slice(`${MEDIA_DIR}/${slug}-`.length));

export const deleteProject = async (slug: string) => {
	const project = (await listProjects()).find((item) => item.slug === slug);
	if (!project) throw new ValidationError('Aquest projecte ja no existeix.');
	const changes: FileChange[] = [{ path: `${PROJECTS_DIR}/${slug}.md`, delete: true }];
	for (const image of project.imatges) {
		const path = toRepoPath(image.src);
		if (!BLOB_URL.test(image.src) && ownsImage(slug, path)) changes.push({ path, delete: true });
	}
	await commitChanges(`Esborra: ${project.titol}\n\nFet des del panell /admin.`, changes);
	await deleteImages(project.imatges.map((image) => image.src));
};
