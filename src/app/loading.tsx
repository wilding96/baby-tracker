import { SheepLoadingScreen } from "@/components/sheep-loader/SheepLoadingScreen";

/** App Router 的路由级加载态：切页时先给反馈，避免白屏 */
export default function Loading() {
  return <SheepLoadingScreen label="正在加载…" />;
}
