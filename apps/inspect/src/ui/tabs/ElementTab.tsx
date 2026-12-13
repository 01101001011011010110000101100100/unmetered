import { Badge, Button, cn, Segmented } from "@unmetered/ui";
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Crosshair,
  Download,
  FileCode2,
  MousePointerClick,
  RefreshCw,
} from "lucide-react";
import { useMemo, type CSSProperties, type ReactNode } from "react";
import { formatColor, suggestPassingColor, type RGBA } from "../../core/color";
import {
  buildDeclarations,
  generateCode,
  PROPERTY_GROUPS,
  type CodeFormat,
} from "../../core/css-gen";
import { convertUnits, roundNumber } from "../../core/format";
import { fileNameFromUrl } from "../../core/messages";
import { familyList, parseShadows, weightName } from "../../core/values";
import type { MatchedRule, RuleDeclaration } from "../../page/rules";
import type { BoxModel, ElementInfo } from "../../page/snapshot";
import { svgDataUrl } from "../../page/svg";
import { useController, useInspector } from "../context";
import {
  CodeBlock,
  ColorRow,
  CopyButton,
  Empty,
  IconButton,
  PropRow,
  Section,
  SwatchChip,
} from "../parts";

export function ElementTab() {
  const controller = useController();
  const selection = useInspector((s) => s.selection);
  const inspecting = useInspector((s) => s.inspecting);
  if (!selection)
    return (
      <Empty
        icon={<MousePointerClick />}
        title="Select an element"
        action={
          !inspecting && (
            <Button
              size="sm"
              variant="primary"
              onClick={() => controller.setInspecting(true)}
            >
              <Crosshair aria-hidden="true" /> Start inspecting
            </Button>
          )
        }
      >
        {inspecting
          ? "Hover over the page to highlight elements, then click one to see its styles, colors, box model and code."
          : "Start inspecting, then click any element on the page."}
      </Empty>
    );
  return <ElementDetails info={selection} />;
}

function ElementDetails({ info }: { info: ElementInfo }) {
  const s = info.computed;
  return (
    <div>
      <Header info={info} />
      <CodeSection info={info} />
      <Section title="Box model">
        <BoxDiagram box={info.box} />
      </Section>
      {info.hasText && <TypographySection info={info} />}
      {info.colors.length > 0 && (
        <Section title="Colors">
          {info.colors.map((c, i) => (
            <ColorRow key={`${c.label}-${i}`} label={c.label} color={c.color} />
          ))}
        </Section>
      )}
      {info.contrast && <ContrastSection contrast={info.contrast} />}
      {(info.image || info.backgroundUrls.length > 0 || info.svg) && (
        <MediaSection info={info} />
      )}
      {(s["box-shadow"] !== "none" || s["text-shadow"] !== "none") && (
        <ShadowSection info={info} />
      )}
      <PropertiesSection info={info} />
      <RulesSection />
      {info.attributes.length > 0 && (
        <Section title="Attributes">
          {info.attributes.map((a) => (
            <PropRow
              key={a.name}
              label={a.name}
              value={a.value || "(empty)"}
              copy={a.value}
            />
          ))}
        </Section>
      )}
    </div>
  );
}

function Header({ info }: { info: ElementInfo }) {
  const controller = useController();
  const { box } = info;
  return (
    <div className="border-b border-line px-4 pt-3 pb-3">
      <nav
        aria-label="Element path"
        className="scrollbar-none mb-2 flex items-center gap-0.5 overflow-x-auto text-[11.5px]"
      >
        {info.ancestors.map((a) => (
          <span key={a.id} className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              onClick={() => controller.selectById(a.id)}
              className="code max-w-[120px] truncate rounded px-1 py-0.5 text-muted hover:bg-hover hover:text-fg"
              title={a.label}
            >
              {a.label.split(/[.#]/)[0]}
            </button>
            <span className="text-subtle" aria-hidden="true">
              ›
            </span>
          </span>
        ))}
        <span className="code shrink-0 rounded bg-accent-soft px-1 py-0.5 font-semibold text-accent-fg">
          {info.tag}
        </span>
      </nav>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="code text-[13px] break-all text-fg">
            <span className="font-semibold text-accent-fg">{info.tag}</span>
            {info.idAttr && (
              <span className="text-[#c026d3] dark:text-[#e879f9]">
                #{info.idAttr}
              </span>
            )}
            {info.classes.map((c) => (
              <span key={c} className="text-muted">
                .{c}
              </span>
            ))}
          </p>
          <p className="mt-1 text-[12px] text-muted tabular">
            {roundNumber(box.width, 1)} × {roundNumber(box.height, 1)} px
            {info.computed.display && <> · {info.computed.display}</>}
            {info.computed.position && info.computed.position !== "static" && (
              <> · {info.computed.position}</>
            )}
          </p>
        </div>
        <div
          className="flex shrink-0 items-center gap-0.5 rounded-lg border border-line bg-surface p-0.5"
          role="group"
          aria-label="Navigate the page"
        >
          <IconButton
            label="Parent (↑)"
            disabled={!info.canParent}
            onClick={() => controller.navigate("parent")}
          >
            <ArrowUp aria-hidden="true" />
          </IconButton>
          <IconButton
            label="First child (↓)"
            disabled={!info.canChild}
            onClick={() => controller.navigate("child")}
          >
            <ArrowDown aria-hidden="true" />
          </IconButton>
          <IconButton
            label="Previous sibling (←)"
            disabled={!info.canPrev}
            onClick={() => controller.navigate("prev")}
          >
            <ArrowLeft aria-hidden="true" />
          </IconButton>
          <IconButton
            label="Next sibling (→)"
            disabled={!info.canNext}
            onClick={() => controller.navigate("next")}
          >
            <ArrowRight aria-hidden="true" />
          </IconButton>
        </div>
      </div>
      {info.text && (
        <p className="mt-2 line-clamp-2 rounded-md bg-surface px-2 py-1.5 text-[12px] text-muted">
          “{info.text}”
        </p>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-1">
        <CopyButton
          text={info.selector}
          label="Selector"
          toastLabel="Copied selector"
        />
        <Button
          size="xs"
          variant="ghost"
          onClick={controller.refreshSelection}
          title="Read the element again"
        >
          <RefreshCw aria-hidden="true" /> Refresh
        </Button>
      </div>
    </div>
  );
}

function CodeSection({ info }: { info: ElementInfo }) {
  const controller = useController();
  const settings = useInspector((s) => s.settings);
  const code = useMemo(() => {
    const selector = info.classes[0]
      ? `.${info.classes[0]}`
      : info.idAttr
        ? `#${info.idAttr}`
        : info.tag;
    return generateCode(
      settings.codeFormat,
      info.computed,
      info.tag,
      settings,
      selector,
    );
  }, [info, settings]);
  return (
    <Section
      title="Code"
      action={
        <>
          <Segmented<CodeFormat>
            size="sm"
            label="Code format"
            value={settings.codeFormat}
            onValueChange={(codeFormat) =>
              controller.updateSettings({ codeFormat })
            }
            options={[
              { value: "css", label: "CSS" },
              { value: "tailwind", label: "Tailwind" },
              { value: "react", label: "React" },
            ]}
          />
          <CopyButton text={code} toastLabel="Copied code" />
        </>
      }
    >
      <CodeBlock code={code || "/* No non-default styles */"} />
      {settings.codeFormat === "tailwind" && (
        <p className="mt-1.5 text-[11px] text-subtle">
          Best-effort Tailwind v4 classes; arbitrary values where no scale
          matches.
        </p>
      )}
    </Section>
  );
}

function BoxDiagram({ box }: { box: BoxModel }) {
  const n = (v: number) => (v === 0 ? "–" : roundNumber(v, 1));
  const Ring = ({
    label,
    values,
    className,
    children,
  }: {
    label: string;
    values: number[];
    className: string;
    children: ReactNode;
  }) => (
    <div
      className={cn(
        "relative rounded-md border border-dashed px-7 py-5 text-center",
        className,
      )}
    >
      <span className="absolute top-0.5 left-1.5 text-[10px] font-medium tracking-wide uppercase opacity-70">
        {label}
      </span>
      <span className="absolute top-1 left-1/2 -translate-x-1/2 text-[11px] tabular">
        {n(values[0])}
      </span>
      <span className="absolute top-1/2 right-1.5 -translate-y-1/2 text-[11px] tabular">
        {n(values[1])}
      </span>
      <span className="absolute bottom-0.5 left-1/2 -translate-x-1/2 text-[11px] tabular">
        {n(values[2])}
      </span>
      <span className="absolute top-1/2 left-1.5 -translate-y-1/2 text-[11px] tabular">
        {n(values[3])}
      </span>
      {children}
    </div>
  );
  return (
    <div className="code text-[#3d2a12] dark:text-[#f5e1c8]">
      <Ring
        label="margin"
        values={box.margin}
        className="border-[#d9a066] bg-[rgba(246,178,107,0.22)]"
      >
        <Ring
          label="border"
          values={box.border}
          className="border-[#d4b13f] bg-[rgba(255,214,102,0.3)] text-[#3b3208] dark:text-[#fbefc0]"
        >
          <Ring
            label="padding"
            values={box.padding}
            className="border-[#7fae69] bg-[rgba(147,196,125,0.3)] text-[#1f3315] dark:text-[#dcefd2]"
          >
            <div className="rounded border border-[#5d8fc2] bg-[rgba(111,168,220,0.35)] px-2 py-2 text-[11.5px] font-medium text-[#0f2740] tabular dark:text-[#d6e8fa]">
              {roundNumber(box.contentWidth, 1)} ×{" "}
              {roundNumber(box.contentHeight, 1)}
            </div>
          </Ring>
        </Ring>
      </Ring>
    </div>
  );
}

function TypographySection({ info }: { info: ElementInfo }) {
  const settings = useInspector((s) => s.settings);
  const s = info.computed;
  const u = (value: string) =>
    convertUnits(value, settings.unit, settings.remBase);
  const weight = Number.parseInt(s["font-weight"], 10) || 400;
  const families = familyList(s["font-family"]);
  return (
    <Section title="Typography">
      <div className="checker mb-2 overflow-hidden rounded-lg border border-line">
        <p
          className="truncate px-3 py-3"
          style={{
            fontFamily: s["font-family"],
            fontSize: `min(${s["font-size"]}, 40px)`,
            fontWeight: s["font-weight"],
            fontStyle: s["font-style"],
            letterSpacing: s["letter-spacing"],
            textTransform: s[
              "text-transform"
            ] as CSSProperties["textTransform"],
            color: s.color,
            lineHeight: 1.3,
            background: info.contrast
              ? formatColor(info.contrast.bg, "rgb")
              : undefined,
          }}
        >
          {info.text || "The quick brown fox"}
        </p>
      </div>
      <PropRow
        label="Font family"
        copy={s["font-family"]}
        value={
          <>
            <span className="font-semibold">{families[0]}</span>
            {families.length > 1 && (
              <span className="text-muted">
                , {families.slice(1).join(", ")}
              </span>
            )}
          </>
        }
      />
      <PropRow label="Size" value={u(s["font-size"])} />
      <PropRow
        label="Weight"
        value={`${weight} · ${weightName(weight)}`}
        copy={String(weight)}
      />
      <PropRow label="Line height" value={u(s["line-height"])} />
      {s["letter-spacing"] !== "normal" && (
        <PropRow label="Letter spacing" value={u(s["letter-spacing"])} />
      )}
      {s["font-style"] !== "normal" && (
        <PropRow label="Style" value={s["font-style"]} />
      )}
      <PropRow label="Align" value={s["text-align"]} />
      {s["text-transform"] !== "none" && (
        <PropRow label="Transform" value={s["text-transform"]} />
      )}
      {s["text-decoration-line"] !== "none" && (
        <PropRow label="Decoration" value={s["text-decoration-line"]} />
      )}
    </Section>
  );
}

function LevelBadge({ pass, label }: { pass: boolean; label: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded px-1.5 text-[11px] leading-5 font-medium",
        pass ? "bg-accent-soft text-accent-fg" : "bg-danger-soft text-danger",
      )}
    >
      {pass ? "✓" : "✕"} {label}
    </span>
  );
}

export function ContrastSummary({
  fg,
  bg,
  ratio,
  large,
}: {
  fg: RGBA;
  bg: RGBA;
  ratio: number;
  large: boolean;
}) {
  const controller = useController();
  const format = useInspector((s) => s.settings.colorFormat);
  const aaTarget = large ? 3 : 4.5;
  const suggestion =
    ratio < aaTarget ? suggestPassingColor(fg, bg, aaTarget) : null;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-3">
        <div
          className="grid size-14 shrink-0 place-items-center rounded-lg border border-line text-[20px] font-semibold"
          style={{
            background: formatColor(bg, "rgb"),
            color: formatColor(fg, "rgb"),
          }}
          aria-hidden="true"
        >
          Aa
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[22px] leading-tight font-semibold text-fg tabular">
            {ratio.toFixed(2)}:1
          </p>
          <div className="mt-1 flex flex-wrap gap-1">
            <LevelBadge pass={ratio >= 4.5} label="AA" />
            <LevelBadge pass={ratio >= 7} label="AAA" />
            <LevelBadge pass={ratio >= 3} label="AA large" />
            <LevelBadge pass={ratio >= 4.5} label="AAA large" />
          </div>
        </div>
      </div>
      <p className="text-[11.5px] text-subtle">
        {large
          ? "Large text: needs 3:1 (AA) or 4.5:1 (AAA)."
          : "Normal text: needs 4.5:1 (AA) or 7:1 (AAA)."}
      </p>
      {suggestion && (
        <button
          type="button"
          onClick={() =>
            controller.copy(
              formatColor(suggestion, format),
              "Copied suggested color",
            )
          }
          className="flex items-center gap-2 rounded-md border border-dashed border-line-strong px-2 py-1.5 text-left text-[12px] hover:bg-hover"
        >
          <SwatchChip color={suggestion} size={16} />
          <span className="text-muted">Closest passing text color</span>
          <span className="code ml-auto text-fg">
            {formatColor(suggestion, format)}
          </span>
        </button>
      )}
    </div>
  );
}

function ContrastSection({
  contrast,
}: {
  contrast: NonNullable<ElementInfo["contrast"]>;
}) {
  return (
    <Section title="Contrast">
      <ContrastSummary
        fg={contrast.fg}
        bg={contrast.bg}
        ratio={contrast.ratio}
        large={contrast.large}
      />
      {contrast.bgImage && (
        <p className="mt-2 flex gap-1.5 text-[11.5px] text-warning">
          <AlertTriangle
            className="mt-px size-3.5 shrink-0"
            aria-hidden="true"
          />
          A background image or gradient sits behind this text. The ratio uses
          the nearest solid color; check it visually.
        </p>
      )}
    </Section>
  );
}

function MediaSection({ info }: { info: ElementInfo }) {
  const controller = useController();
  const download = (url: string) =>
    controller.downloadAsset({
      key: url,
      kind: "image",
      url,
      name: fileNameFromUrl(url),
      format: "",
      count: 1,
      ids: [],
    });
  return (
    <Section title={info.svg ? "SVG" : "Image"}>
      {info.image && (
        <div className="flex gap-3">
          <div className="checker grid size-20 shrink-0 place-items-center overflow-hidden rounded-lg border border-line">
            <img
              src={info.image.url}
              alt=""
              className="max-h-full max-w-full object-contain"
            />
          </div>
          <div className="min-w-0 flex-1 text-[12px]">
            <p className="truncate font-medium text-fg" title={info.image.url}>
              {fileNameFromUrl(info.image.url)}
            </p>
            <p className="text-muted tabular">
              {info.image.width} × {info.image.height} px{" "}
              {info.image.format && `· ${info.image.format}`}
            </p>
            {info.image.alt ? (
              <p className="truncate text-muted">alt: {info.image.alt}</p>
            ) : (
              <p className="text-warning">No alt text</p>
            )}
            <div className="mt-1 flex gap-1">
              <Button
                size="xs"
                variant="secondary"
                onClick={() => download(info.image!.url)}
              >
                <Download aria-hidden="true" /> Download
              </Button>
              <CopyButton
                text={info.image.url}
                label="URL"
                toastLabel="Copied image URL"
              />
            </div>
          </div>
        </div>
      )}
      {info.svg && (
        <div className="flex gap-3">
          <div className="checker grid size-20 shrink-0 place-items-center overflow-hidden rounded-lg border border-line p-2">
            <img
              src={svgDataUrl(info.svg)}
              alt=""
              className="max-h-full max-w-full"
            />
          </div>
          <div className="flex flex-col items-start gap-1">
            <p className="text-[12px] text-muted">
              {(info.svg.length / 1024).toFixed(1)} KB markup
            </p>
            <CopyButton
              text={info.svg}
              label="Copy SVG"
              toastLabel="Copied SVG markup"
            />
            <Button
              size="xs"
              variant="ghost"
              onClick={() =>
                controller.saveFile(
                  info.svg!,
                  `${info.idAttr || info.classes[0] || "icon"}.svg`,
                  "image/svg+xml",
                )
              }
            >
              <FileCode2 aria-hidden="true" /> Save .svg
            </Button>
          </div>
        </div>
      )}
      {info.backgroundUrls.map((url) => (
        <div key={url} className="mt-2 flex items-center gap-2">
          <div className="checker size-9 shrink-0 overflow-hidden rounded border border-line">
            <img src={url} alt="" className="size-full object-cover" />
          </div>
          <span
            className="code min-w-0 flex-1 truncate text-[11.5px] text-muted"
            title={url}
          >
            {fileNameFromUrl(url)}
          </span>
          <IconButton
            label="Download background image"
            onClick={() => download(url)}
          >
            <Download aria-hidden="true" />
          </IconButton>
        </div>
      ))}
    </Section>
  );
}

function ShadowSection({ info }: { info: ElementInfo }) {
  const s = info.computed;
  const shadows = [
    ...parseShadows(s["box-shadow"]).map((shadow) => ({
      ...shadow,
      kind: "Box",
    })),
    ...parseShadows(s["text-shadow"]).map((shadow) => ({
      ...shadow,
      kind: "Text",
    })),
  ];
  return (
    <Section title="Shadows">
      {s["box-shadow"] !== "none" && (
        <div className="mb-3 grid h-16 place-items-center rounded-lg border border-line bg-surface">
          <div
            className="size-9 rounded-md bg-surface"
            style={{ boxShadow: s["box-shadow"] }}
            aria-hidden="true"
          />
        </div>
      )}
      {shadows.map((shadow, i) => (
        <PropRow
          key={i}
          label={`${shadow.kind}${shadow.inset ? " (inset)" : ""}`}
          value={`x ${shadow.x}  y ${shadow.y}  blur ${shadow.blur}${shadow.kind === "Box" ? `  spread ${shadow.spread}` : ""}`}
          copy={shadow.raw}
        />
      ))}
    </Section>
  );
}

const GROUP_LABELS: [keyof typeof PROPERTY_GROUPS, string][] = [
  ["layout", "Layout"],
  ["flex", "Flex & grid"],
  ["spacing", "Spacing"],
  ["background", "Background"],
  ["border", "Border & outline"],
  ["effects", "Effects"],
];

function PropertiesSection({ info }: { info: ElementInfo }) {
  const settings = useInspector((s) => s.settings);
  const declarations = useMemo(
    () => buildDeclarations(info.computed, info.tag, settings),
    [info, settings],
  );
  const groups = GROUP_LABELS.map(([key, label]) => {
    const members = PROPERTY_GROUPS[key] as readonly string[];
    const items = declarations.filter((d) => {
      if (key === "spacing")
        return d.property === "margin" || d.property === "padding";
      if (key === "border")
        return (
          d.property.startsWith("border") || d.property.startsWith("outline")
        );
      return (
        members.includes(d.property) ||
        (key === "layout" && d.property.startsWith("overflow"))
      );
    });
    return { label, items };
  }).filter((g) => g.items.length > 0);
  if (groups.length === 0) return null;
  return (
    <Section title="Properties">
      {groups.map((group) => (
        <div key={group.label} className="mb-2 last:mb-0">
          <p className="mb-0.5 text-[11.5px] font-medium text-fg">
            {group.label}
          </p>
          {group.items.map((d) => (
            <PropRow
              key={d.property}
              label={d.property}
              value={d.value}
              copy={`${d.property}: ${d.value};`}
            />
          ))}
        </div>
      ))}
    </Section>
  );
}

function Declarations({ items }: { items: RuleDeclaration[] }) {
  return (
    <div className="code text-[11.5px]">
      {items.map((d, i) => (
        <div key={i} className="break-words">
          <span className="text-[#0e7490] dark:text-[#67e8f9]">
            {d.property}
          </span>
          <span className="text-subtle">: </span>
          <span className="text-fg">{d.value}</span>
          {d.important && <span className="text-danger"> !important</span>}
          <span className="text-subtle">;</span>
        </div>
      ))}
    </div>
  );
}

function RuleCard({
  rule,
}: {
  rule: Pick<MatchedRule, "selector" | "source" | "declarations"> & {
    badge?: string;
    media?: string;
  };
}) {
  return (
    <div className="mb-2 rounded-lg border border-line bg-surface p-2.5 last:mb-0">
      <div className="mb-1 flex items-start gap-2">
        <p className="code min-w-0 flex-1 text-[11.5px] font-semibold break-words text-fg">
          {rule.selector}
        </p>
        {rule.badge && <Badge>{rule.badge}</Badge>}
      </div>
      <Declarations items={rule.declarations} />
      <p
        className="mt-1 truncate text-[10.5px] text-subtle"
        title={rule.source}
      >
        {rule.source}
        {rule.media && ` · @media ${rule.media}`}
      </p>
    </div>
  );
}

function RulesSection() {
  const controller = useController();
  const rules = useInspector((s) => s.rules);
  if (!rules)
    return (
      <Section title="CSS rules">
        <p className="mb-2 text-[12px] text-muted">
          See the stylesheet rules that apply, in precedence order, plus{" "}
          <b className="font-medium text-fg">:hover</b>,{" "}
          <b className="font-medium text-fg">:focus</b> and{" "}
          <b className="font-medium text-fg">:active</b> styles.
        </p>
        <Button size="sm" variant="secondary" onClick={controller.loadRules}>
          <FileCode2 aria-hidden="true" /> Show matched rules
        </Button>
      </Section>
    );
  return (
    <>
      <Section title={`States (${rules.states.length})`}>
        {rules.states.length === 0 ? (
          <p className="text-[12px] text-muted">
            No :hover, :focus or :active rules found in readable stylesheets.
          </p>
        ) : (
          rules.states.map((rule, i) => (
            <RuleCard key={i} rule={{ ...rule, badge: `:${rule.state}` }} />
          ))
        )}
      </Section>
      <Section
        title={`Matched rules (${rules.matched.length + (rules.inline.length ? 1 : 0)})`}
      >
        {rules.inline.length > 0 && (
          <RuleCard
            rule={{
              selector: "element.style",
              source: "style attribute",
              declarations: rules.inline,
              badge: "inline",
            }}
          />
        )}
        {rules.matched.map((rule, i) => (
          <RuleCard
            key={i}
            rule={{ ...rule, badge: rule.specificity.join(",") }}
          />
        ))}
        {rules.matched.length === 0 && rules.inline.length === 0 && (
          <p className="text-[12px] text-muted">
            Only browser default styles apply.
          </p>
        )}
        {rules.blockedSheets > 0 && (
          <p className="mt-2 flex gap-1.5 text-[11.5px] text-muted">
            <AlertTriangle
              className="mt-px size-3.5 shrink-0 text-warning"
              aria-hidden="true"
            />
            {rules.blockedSheets} stylesheet
            {rules.blockedSheets === 1 ? " is" : "s are"} served from another
            origin without CORS, so the browser does not let extensions read{" "}
            {rules.blockedSheets === 1 ? "its" : "their"} rules. Computed values
            above are still exact.
          </p>
        )}
        {rules.truncated && (
          <p className="mt-1 text-[11.5px] text-muted">
            This page has over 30,000 rules; only the first 30,000 were checked.
          </p>
        )}
      </Section>
    </>
  );
}
