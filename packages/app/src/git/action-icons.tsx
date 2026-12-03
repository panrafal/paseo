import { withUnistyles } from "react-native-unistyles";
import {
  Archive,
  ArrowBigUpDash,
  ArrowDownUp,
  ArrowUpFromLine,
  Download,
  GitCommitHorizontal,
  GitMerge,
  RefreshCcw,
  RotateCcw,
  Upload,
} from "lucide-react-native";
import type { Theme } from "@/styles/theme";

const ThemedGitCommitHorizontal = withUnistyles(GitCommitHorizontal);
const ThemedDownload = withUnistyles(Download);
const ThemedUpload = withUnistyles(Upload);
const ThemedArrowDownUp = withUnistyles(ArrowDownUp);
const ThemedArrowUpFromLine = withUnistyles(ArrowUpFromLine);
const ThemedRotateCcw = withUnistyles(RotateCcw);
const ThemedArrowBigUpDash = withUnistyles(ArrowBigUpDash);
const ThemedGitMerge = withUnistyles(GitMerge);
const ThemedRefreshCcw = withUnistyles(RefreshCcw);
const ThemedArchive = withUnistyles(Archive);

const mutedColorMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

export const GIT_ACTION_ICONS = {
  commit: <ThemedGitCommitHorizontal size={16} uniProps={mutedColorMapping} />,
  commitAndPush: <ThemedArrowUpFromLine size={16} uniProps={mutedColorMapping} />,
  pull: <ThemedDownload size={16} uniProps={mutedColorMapping} />,
  push: <ThemedUpload size={16} uniProps={mutedColorMapping} />,
  pullAndPush: <ThemedArrowDownUp size={16} uniProps={mutedColorMapping} />,
  resetToUpstream: <ThemedRotateCcw size={16} uniProps={mutedColorMapping} />,
  forcePush: <ThemedArrowBigUpDash size={16} uniProps={mutedColorMapping} />,
  merge: <ThemedGitMerge size={16} uniProps={mutedColorMapping} />,
  mergeFromBase: <ThemedRefreshCcw size={16} uniProps={mutedColorMapping} />,
  archive: <ThemedArchive size={16} uniProps={mutedColorMapping} />,
};
