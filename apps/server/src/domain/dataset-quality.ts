export interface QualityGateOptions {
  requiredFields?: string[];
  primaryKeyField?: string;
  allowEmpty?: boolean;
  /** Maximum permitted fractional drop vs previous active snapshot (e.g. 0.5 = reject >50% drop). */
  maxRowDropRatio?: number;
  validateRow?: (row: Record<string, unknown>, index: number) => string | null;
}

export interface QualityReport {
  ok: boolean;
  rowCount: number;
  previousRowCount: number | null;
  issues: string[];
}

const MAX_QUALITY_ISSUES = 20;

export function evaluateQualityGate(
  rows: Array<Record<string, unknown>>,
  previousRowCount: number | null,
  quality?: QualityGateOptions,
): QualityReport {
  const issues: string[] = [];
  const allowEmpty = quality?.allowEmpty ?? false;

  if (rows.length === 0 && !allowEmpty) {
    issues.push("Batch is empty and allowEmpty is false");
  }

  if (
    previousRowCount !== null &&
    previousRowCount > 0 &&
    quality?.maxRowDropRatio !== undefined &&
    rows.length < previousRowCount * (1 - quality.maxRowDropRatio)
  ) {
    issues.push(
      `Row count dropped from ${previousRowCount} to ${rows.length} (exceeds maxRowDropRatio=${quality.maxRowDropRatio})`,
    );
  }

  const seenKeys = new Set<string>();
  const requiredFields = quality?.requiredFields ?? [];
  const pkField = quality?.primaryKeyField;

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (!row || typeof row !== "object" || Array.isArray(row)) {
      issues.push(`Row ${i} is not a plain object`);
      if (issues.length >= MAX_QUALITY_ISSUES) break;
      continue;
    }

    for (const field of requiredFields) {
      if (!(field in row) || row[field] === undefined || row[field] === null) {
        issues.push(`Row ${i} missing required field "${field}"`);
        if (issues.length >= MAX_QUALITY_ISSUES) break;
      }
    }

    if (pkField) {
      const keyVal = row[pkField];
      if (keyVal === undefined || keyVal === null || String(keyVal).trim() === "") {
        issues.push(`Row ${i} missing primary key "${pkField}"`);
      } else {
        const keyStr = String(keyVal);
        if (seenKeys.has(keyStr)) {
          issues.push(`Duplicate primary key "${pkField}=${keyStr}" at row ${i}`);
        } else {
          seenKeys.add(keyStr);
        }
      }
    }

    if (quality?.validateRow) {
      const customIssue = quality.validateRow(row, i);
      if (customIssue) issues.push(`Row ${i}: ${customIssue}`);
    }

    if (issues.length >= MAX_QUALITY_ISSUES) break;
  }

  return {
    ok: issues.length === 0,
    rowCount: rows.length,
    previousRowCount,
    issues,
  };
}
