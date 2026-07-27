import 'server-only';

/**
 * Persist a composed home page.
 *
 * Writes go through the admin client because `/api/compose` runs on the server
 * with a bearer token rather than a database session — `auth.uid()` is null
 * there, so `user_id` is written explicitly from the authenticated caller. The
 * per-user RLS policies still govern every read the browser makes.
 *
 * One composition per project (unique index on `project_id`), so saving is the
 * update-then-insert upsert idiom used elsewhere in the app.
 */

import { getAdminClient } from '@/lib/billing/admin';
import type { StoreBrief } from '@/lib/ai/schema';
import type { ComposedSection } from './events';
import type { StyleFamily } from '@/lib/sections/types';

export interface SaveCompositionInput {
  projectId: string;
  userId: string;
  prompt: string;
  brief: StoreBrief;
  styleFamily: StyleFamily;
  sections: ComposedSection[];
  templateJson: string;
}

export async function saveComposition(input: SaveCompositionInput): Promise<void> {
  const client = getAdminClient();

  const values = {
    prompt: input.prompt,
    brief: input.brief,
    style_family: input.styleFamily,
    sections: input.sections,
    template_json: input.templateJson,
    updated_at: new Date().toISOString(),
  };

  const { data: updated, error: updateError } = await client.database
    .from('project_compositions')
    .update(values)
    .eq('project_id', input.projectId)
    .select();

  if (updateError) {
    throw new Error(updateError.message ?? 'Failed to update composition.');
  }
  if (Array.isArray(updated) && updated.length > 0) return;

  const { error: insertError } = await client.database
    .from('project_compositions')
    .insert([{ project_id: input.projectId, user_id: input.userId, ...values }])
    .select();

  if (insertError) {
    throw new Error(insertError.message ?? 'Failed to save composition.');
  }
}

export interface StoredComposition {
  brief: StoreBrief;
  styleFamily: StyleFamily;
  sections: ComposedSection[];
  templateJson: string;
}

/**
 * Load a project's composition. Scoped by `user_id` as well as `project_id`
 * because the admin client bypasses RLS — ownership has to be enforced here.
 * Returns null when the project has no composition or belongs to someone else.
 */
export async function loadComposition(
  projectId: string,
  userId: string
): Promise<StoredComposition | null> {
  const { data, error } = await getAdminClient()
    .database.from('project_compositions')
    .select('brief,style_family,sections,template_json')
    .eq('project_id', projectId)
    .eq('user_id', userId)
    .limit(1);

  if (error) {
    throw new Error(error.message ?? 'Failed to load composition.');
  }
  const row = (Array.isArray(data) ? data[0] : data) as
    | {
        brief: StoreBrief;
        style_family: StyleFamily;
        sections: ComposedSection[];
        template_json: string;
      }
    | undefined;
  if (!row) return null;

  return {
    brief: row.brief,
    styleFamily: row.style_family,
    sections: row.sections,
    templateJson: row.template_json,
  };
}
