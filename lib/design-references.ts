import { insforge } from './insforge';

/**
 * Design-reference repository — all `design_references` table access lives here
 * (AGENTS.md §14/§17). A design reference is a UI mockup (PNG/JPG/WebP) the user
 * uploads for the AI to analyze and recreate as a page. Runs in the browser
 * against the InsForge SDK; RLS scopes every row to its owner.
 */

export interface DesignReferenceRow {
  id: string;
  project_id: string;
  user_id: string;
  storage_key: string;
  url: string;
  mime_type: string;
  width: number;
  height: number;
  created_at: string;
}

export interface DesignReferenceInput {
  key: string;
  url: string;
  mimeType: string;
  width: number;
  height: number;
}

/** Record an uploaded design reference for a project. */
export async function saveDesignReference(
  projectId: string,
  reference: DesignReferenceInput
): Promise<void> {
  const { error } = await insforge.database
    .from('design_references')
    .insert([
      {
        project_id: projectId,
        storage_key: reference.key,
        url: reference.url,
        mime_type: reference.mimeType,
        width: reference.width,
        height: reference.height,
      },
    ])
    .select();

  if (error) {
    throw new Error(error.message ?? 'Failed to save the design reference.');
  }
}

/**
 * The most recently uploaded design reference for a project, or null. Used when
 * an editor session opens so a project created from an uploaded design can
 * generate from that image on its founding turn.
 */
export async function getLatestDesignReference(
  projectId: string
): Promise<DesignReferenceRow | null> {
  const { data, error } = await insforge.database
    .from('design_references')
    .select('*')
    .eq('project_id', projectId)
    .order('created_at', { ascending: false })
    .limit(1);

  if (error) {
    throw new Error(error.message ?? 'Failed to load the design reference.');
  }

  const row = Array.isArray(data) ? data[0] : data;
  return (row as DesignReferenceRow) ?? null;
}
