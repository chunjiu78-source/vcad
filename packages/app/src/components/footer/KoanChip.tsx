import { useEffect, useMemo, useState } from "react";
import { useDocumentStore, useUiStore, useEngineStore, t, tFmt } from "@vcad/core";
import { useLocaleStore } from "@/stores/locale-store";
import { FooterChip } from "@/components/footer/FooterChip";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

const KOAN_KEYS = [
  "status.koan_0",
  "status.koan_1",
  "status.koan_2",
  "status.koan_3",
  "status.koan_4",
] as const;

const ROTATE_MS = 18_000;

export type FooterModeBadge = "drafting" | "assembly";

const MODE_META: Record<
  FooterModeBadge,
  { labelKey: "status.mode_drafting" | "status.mode_assembly"; dot: string; text: string }
> = {
  drafting: {
    labelKey: "status.mode_drafting",
    dot: "bg-stone-300",
    text: "text-stone-300",
  },
  assembly: {
    labelKey: "status.mode_assembly",
    dot: "bg-cyan-400",
    text: "text-cyan-400",
  },
};

/**
 * Idle-zone chip.
 *
 * Priority of what occupies the slot:
 *   1. selection > 0 — selection summary (count + name when single).
 *   2. mode badge — colored dot + label for the active app mode
 *      (drafting / assembly). Sketch is intentionally skipped
 *      because the sketch ribbon already covers it. Raytrace lives in
 *      its own right-side chip (`RaytraceChip`) since it's a render
 *      flag rather than a workspace mode.
 *   3. parts > 0 — gentle stat about the document (parts · k tris).
 *   4. empty doc — rotating koan, cycling every 18s.
 */
export function KoanChip({
  className,
  divider,
  mode,
}: {
  className?: string;
  divider?: boolean;
  mode?: FooterModeBadge | null;
}) {
  const parts = useDocumentStore((s) => s.parts);
  const selectedPartIds = useUiStore((s) => s.selectedPartIds);
  const scene = useEngineStore((s) => s.scene);
  useLocaleStore((s) => s.locale);

  const [koanIdx, setKoanIdx] = useState(() => Math.floor(Math.random() * KOAN_KEYS.length));
  useEffect(() => {
    const id = window.setInterval(() => {
      setKoanIdx((i) => (i + 1) % KOAN_KEYS.length);
    }, ROTATE_MS);
    return () => window.clearInterval(id);
  }, []);

  const selCount = selectedPartIds.size;

  const triangles = useMemo(() => {
    if (!scene) return 0;
    let total = 0;
    for (const p of scene.parts) total += p.mesh.indices.length / 3;
    if (scene.instances) {
      for (const i of scene.instances) total += i.mesh.indices.length / 3;
    }
    return Math.round(total);
  }, [scene]);

  let content: React.ReactNode;
  let title: string;
  if (selCount > 0) {
    if (selCount === 1) {
      const part = parts.find((p) => p.id === Array.from(selectedPartIds)[0]);
      title = part?.name ?? tFmt("status.sel", { count: "1" });
    } else {
      title = tFmt("status.sel", { count: String(selCount) });
    }
  } else if (mode) {
    const meta = MODE_META[mode];
    title = t(meta.labelKey);
  } else if (parts.length > 0) {
    const countLabel = tFmt(parts.length === 1 ? "status.part" : "status.parts", {
      count: String(parts.length),
    });
    title = `${countLabel}${
      triangles > 0 ? ` · ${tFmt("status.tris", { count: formatTris(triangles) })}` : ""
    }`;
  } else {
    title = t("status.empty_doc");
  }

  if (selCount > 0) {
    if (selCount === 1) {
      const part = parts.find((p) => p.id === Array.from(selectedPartIds)[0]);
      content = (
        <span className="text-brand truncate max-w-[14rem]">
          {part?.name ?? tFmt("status.sel", { count: "1" })}
        </span>
      );
    } else {
      content = (
        <span className="text-brand tabular-nums">
          {tFmt("status.sel", { count: String(selCount) })}
        </span>
      );
    }
  } else if (mode) {
    const meta = MODE_META[mode];
    content = (
      <span
        key={mode}
        className={cn(
          "inline-flex items-center gap-1.5 uppercase tracking-[0.15em] font-medium",
          meta.text,
          "animate-in fade-in duration-300",
        )}
      >
        <span
          className={cn("inline-block w-1.5 h-1.5 rounded-full", meta.dot)}
          aria-hidden
        />
        {t(meta.labelKey)}
      </span>
    );
  } else if (parts.length > 0) {
    content = (
      <span className="text-text-muted">
        {tFmt(parts.length === 1 ? "status.part" : "status.parts", { count: String(parts.length) })}
        {triangles > 0 && (
          <>
            <span className="text-text-muted/40 mx-1.5">·</span>
            {tFmt("status.tris", { count: formatTris(triangles) })}
          </>
        )}
      </span>
    );
  } else {
    content = (
      <span
        key={koanIdx}
        className={cn(
          "text-text-muted/60 italic",
          "animate-in fade-in duration-500",
        )}
      >
        {t(KOAN_KEYS[koanIdx]!)}
      </span>
    );
  }

  return (
    <Tooltip side="top" content={title}>
      <FooterChip
        divider={divider}
        className={cn("hidden lg:flex", className)}
      >
        {content}
      </FooterChip>
    </Tooltip>
  );
}

function formatTris(n: number): string {
  if (n < 1000) return n.toString();
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`;
  return `${(n / 1_000_000).toFixed(1)}M`;
}
