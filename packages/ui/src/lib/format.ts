export function formatTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.toISOString().replace("T", " ").slice(0, 16)} UTC`;
}

export function formatShortDate(iso: string): string {
  if (iso.length >= 10) return iso.slice(0, 10);
  return iso;
}

export function priorityLabel(priority: number): string {
  switch (priority) {
    case 0:
      return "P0 Urgent";
    case 1:
      return "P1 High";
    case 2:
      return "P2 Normal";
    default:
      return "P3 Low";
  }
}

export function folderLabel(folder: string): string {
  return folder === "" ? "(root)" : folder;
}

export function isValidActorId(value: string): boolean {
  return /^(human|agent):[a-z0-9][a-z0-9-_]*$/.test(value.trim());
}
