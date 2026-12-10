import { withUnistyles } from "react-native-unistyles";
import Archive from "lucide-react-native/icons/archive";
import ArrowBigUpDash from "lucide-react-native/icons/arrow-big-up-dash";
import ArrowDownUp from "lucide-react-native/icons/arrow-down-up";
import ArrowUpFromLine from "lucide-react-native/icons/arrow-up-from-line";
import Download from "lucide-react-native/icons/download";
import GitCommitHorizontal from "lucide-react-native/icons/git-commit-horizontal";
import GitMerge from "lucide-react-native/icons/git-merge";
import RefreshCcw from "lucide-react-native/icons/refresh-ccw";
import RotateCcw from "lucide-react-native/icons/rotate-ccw";
import Upload from "lucide-react-native/icons/upload";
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
