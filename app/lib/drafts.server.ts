import fs from "fs/promises";
import path from "path";
import matter from "gray-matter";

const DRAFTS_DIR = path.join(process.cwd(), "content/drafts");
const POSTS_DIR = path.join(process.cwd(), "content/posts");

/**
 * Converts a human-readable title to a filesystem-safe slug.
 * "My Cool Blog Post" → "my-cool-blog-post"
 */
export function titleToSlug(title: string): string {
  return title
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")  // strip special chars
    .replace(/\s+/g, "-")           // spaces → hyphens
    .replace(/-+/g, "-")            // collapse multiple hyphens
    .replace(/^-|-$/g, "");          // trim leading/trailing hyphens
}

export interface DraftMeta {
  slug: string;
  title: string;
  date: string;
  description?: string;
  tags?: string[];
}

export interface Draft extends DraftMeta {
  content: string; // RAW markdown, not HTML
}

/**
 * Gets all drafts from the drafts directory
 * Returns empty array if directory doesn't exist
 */
export async function getAllDrafts(): Promise<DraftMeta[]> {
  let files: string[] = [];
  try {
    files = await fs.readdir(DRAFTS_DIR);
  } catch {
    return [];
  }
  const drafts = await Promise.all(
    files
      .filter((file) => file.endsWith(".md"))
      .map(async (file) => {
        const slug = file.replace(/\.md$/, "");
        const filePath = path.join(DRAFTS_DIR, file);
        const content = await fs.readFile(filePath, "utf-8");
        const { data } = matter(content);
        return {
          slug,
          title: data.title || slug,
          date: data.date || new Date().toISOString(),
          description: data.description,
          tags: data.tags,
        } as DraftMeta;
      })
  );

  return drafts.sort(
    (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
  );
}

/**
 * Gets a draft by slug
 * Returns RAW markdown content (not HTML) for editing
 * Returns null if file doesn't exist
 */
export async function getDraftBySlug(slug: string): Promise<Draft | null> {
  const filePath = path.join(DRAFTS_DIR, `${slug}.md`);
  try {
    const fileContent = await fs.readFile(filePath, "utf-8");
    const { data, content } = matter(fileContent);
    return {
      slug,
      title: data.title || slug,
      date: data.date || new Date().toISOString(),
      description: data.description,
      tags: data.tags,
      content, // RAW markdown, not HTML
    };
  } catch {
    return null;
  }
}

/**
 * Saves a draft with the given frontmatter and content
 * Uses gray-matter to stringify frontmatter and content together
 */
export async function saveDraft(
  slug: string,
  frontmatter: Omit<DraftMeta, "slug">,
  content: string
): Promise<void> {
  const filePath = path.join(DRAFTS_DIR, `${slug}.md`);
  const fileContent = matter.stringify(content, frontmatter);

  // Ensure drafts directory exists
  try {
    await fs.mkdir(DRAFTS_DIR, { recursive: true });
  } catch {
    // Directory already exists or creation failed
  }

  await fs.writeFile(filePath, fileContent, "utf-8");
}

/**
 * Creates a new draft with default frontmatter
 */
export async function createDraft(slug: string, title?: string): Promise<void> {
  const defaultFrontmatter = {
    title: title || slug,
    date: new Date().toISOString(),
    description: "",
    tags: [],
  };
  const defaultContent = "";

  await saveDraft(slug, defaultFrontmatter, defaultContent);
}

/**
 * Publishes a draft by moving it from drafts to posts directory
 * Creates posts directory if it doesn't exist
 */
export async function publishDraft(slug: string): Promise<void> {
  const draftPath = path.join(DRAFTS_DIR, `${slug}.md`);
  const postPath = path.join(POSTS_DIR, `${slug}.md`);

  // Ensure posts directory exists
  try {
    await fs.mkdir(POSTS_DIR, { recursive: true });
  } catch {
    // Directory already exists or creation failed
  }

  // Move file from drafts to posts
  await fs.rename(draftPath, postPath);
}

/**
 * Renames a draft by moving its file to a new slug.
 */
export async function renameDraft(oldSlug: string, newSlug: string): Promise<void> {
  const oldPath = path.join(DRAFTS_DIR, `${oldSlug}.md`);
  const newPath = path.join(DRAFTS_DIR, `${newSlug}.md`);

  // Ensure target doesn't already exist
  try {
    await fs.access(newPath);
    throw new Error(`Draft "${newSlug}" already exists`);
  } catch (err: any) {
    if (err.code !== 'ENOENT') throw err;
    // ENOENT is fine — target doesn't exist yet
  }

  await fs.rename(oldPath, newPath);
}

/**
 * Deletes a draft by removing its file from the drafts directory
 */
export async function deleteDraft(slug: string): Promise<void> {
  const draftPath = path.join(DRAFTS_DIR, `${slug}.md`);
  await fs.unlink(draftPath);
}
