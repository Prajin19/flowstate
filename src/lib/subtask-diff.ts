export interface SubtaskDraftItem {
  id?: string;
  title: string;
  completed: boolean;
}

export interface SubtaskChangesPayload {
  add?: Array<{ title: string; completed?: boolean }>;
  update?: Array<{ id: string; title?: string; completed?: boolean }>;
  deleteIds?: string[];
}

/**
 * Computes minimal subtask changes between initial and edited dialog state so
 * unmodified subtasks (and ticks made concurrently in another window) are untouched.
 */
export function diffSubtasks(
  initial: ReadonlyArray<{ id: string; title: string; completed: boolean }>,
  current: ReadonlyArray<SubtaskDraftItem>
): SubtaskChangesPayload | null {
  const initialById = new Map(initial.map((s) => [s.id, s]));
  const currentIds = new Set<string>();

  const add: Array<{ title: string; completed?: boolean }> = [];
  const update: Array<{ id: string; title?: string; completed?: boolean }> = [];

  for (const item of current) {
    const cleanTitle = item.title.trim();
    if (!cleanTitle) continue;

    if (!item.id) {
      add.push({ title: cleanTitle, completed: item.completed });
      continue;
    }

    currentIds.add(item.id);
    const orig = initialById.get(item.id);
    if (!orig) continue;

    const patch: { id: string; title?: string; completed?: boolean } = { id: item.id };
    let changed = false;
    if (cleanTitle !== orig.title) {
      patch.title = cleanTitle;
      changed = true;
    }
    if (item.completed !== orig.completed) {
      patch.completed = item.completed;
      changed = true;
    }
    if (changed) {
      update.push(patch);
    }
  }

  const deleteIds = initial.filter((s) => !currentIds.has(s.id)).map((s) => s.id);

  if (add.length === 0 && update.length === 0 && deleteIds.length === 0) {
    return null;
  }

  return {
    ...(add.length > 0 ? { add } : {}),
    ...(update.length > 0 ? { update } : {}),
    ...(deleteIds.length > 0 ? { deleteIds } : {}),
  };
}
