/** Histórico de versões, recuperação e Git opcional (M7-07; Req §8). */
export {
  AUTO_KEEP_DAYS,
  HISTORY_DIR,
  applyRetention,
  collectTrackedFiles,
  createPoint,
  historySize,
  listPoints,
  pointsToKeep,
  restorePoint,
  tagPointWithBuild,
  tryCreateAutoPoint,
  type CreatePointOptions,
  type HistoryPoint,
  type PointKind,
} from './points';
export { GitError, commitNamedPoint, createGitClient, describeConflict, type EntityConflict, type GitClient, type GitResult, type GitRun, type ReceiveResult, type Side } from './git';
