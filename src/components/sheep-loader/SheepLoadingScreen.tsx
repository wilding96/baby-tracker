"use client";

import { useEffect, useState } from "react";
import { SheepLoader } from "./SheepLoader";

type SheepLoadingScreenProps = {
  label?: string;
  /**
   * 真实进度 0–100。
   * 不传时使用内部缓动的“假进度”，停在 99 等 loading 卸载。
   */
  value?: number;
};

/**
 * 全屏羊群加载页。
 * 路由级 loading（没有真实进度）和页面内初始化 loading（有阶段进度）共用。
 */
export function SheepLoadingScreen({
  label = "正在加载…",
  value,
}: SheepLoadingScreenProps) {
  const isControlled = typeof value === "number";
  const [fakeValue, setFakeValue] = useState(6);

  useEffect(() => {
    if (isControlled) return;

    const timer = window.setInterval(() => {
      setFakeValue((prev) => {
        if (prev >= 99) return 99;
        // 前期快、后期慢，停在 99 让最后一只羊在栏外等着
        return Math.min(99, prev + Math.max(0.6, (99 - prev) * 0.06));
      });
    }, 140);

    return () => window.clearInterval(timer);
  }, [isControlled]);

  return (
    <div className="island-page flex min-h-screen items-center justify-center px-6 pb-20">
      <div className="w-full max-w-md">
        <SheepLoader
          value={typeof value === "number" ? value : fakeValue}
          label={label}
        />
      </div>
    </div>
  );
}
