export function getVersionNumber(
  version: { versionNumber?: number | null } | null | undefined,
  fallbackIndex: number
): number {
  const n = version?.versionNumber;
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 ? n : fallbackIndex + 1;
}

export function stampVersionNumbers<T extends { versionNumber?: number | null }>(
  versions: T[],
  existingNext?: number | null
): { versions: Array<T & { versionNumber: number }>; nextVersionNumber: number } {
  let maxNum = 0;
  const stamped = versions.map((v, idx) => {
    const num = getVersionNumber(v, idx);
    if (num > maxNum) maxNum = num;
    return v.versionNumber === num
      ? (v as T & { versionNumber: number })
      : { ...v, versionNumber: num };
  });
  const storedNext =
    typeof existingNext === 'number' && Number.isInteger(existingNext) && existingNext >= 1
      ? existingNext
      : 1;
  return {
    versions: stamped,
    nextVersionNumber: Math.max(storedNext, maxNum + 1),
  };
}

export function appendVersionWithNumber<T extends { versionNumber?: number | null }>(
  prevVersions: T[],
  newVersion: T,
  existingNext?: number | null
): {
  versions: Array<T & { versionNumber: number }>;
  appended: T & { versionNumber: number };
  nextVersionNumber: number;
} {
  const { versions: base, nextVersionNumber } = stampVersionNumbers(prevVersions, existingNext);
  const appended = { ...newVersion, versionNumber: nextVersionNumber };
  return {
    versions: [...base, appended],
    appended,
    nextVersionNumber: nextVersionNumber + 1,
  };
}
