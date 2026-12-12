import { ChevronDownIcon } from "@src/icons";
import { openModal } from "@src/utils/modalManager.js";
import { getStorageItem, setStorageItem } from "@src/utils/storage.js";
import { releases } from "./releases.js";

const readKey = "release-notes:last-read";

function ReleaseNotes() {
  return (
    <div className="space-y-3">
      {releases.map(({ version, date, title, summary, sections }, index) => (
        <details
          className="group rounded-xl border border-gray-200 dark:border-gray-600"
          open={index === 0 ? "open" : null}
        >
          <summary className="flex cursor-pointer list-none items-center gap-2 p-4">
            <div className="min-w-0 flex-1">
              <div className="mb-1 flex items-center gap-2 text-xs">
                <span className="bgm-color font-semibold">v{version}</span>
                <time className="opacity-60" dateTime={date}>
                  {date}
                </time>
              </div>
              <div className="text-base font-semibold">{title}</div>
            </div>
            <ChevronDownIcon className="size-4 shrink-0 opacity-60 group-open:rotate-180" />
          </summary>
          <div className="space-y-4 px-4 pb-4 text-sm leading-relaxed">
            <p className="rounded-lg bg-gray-500/10 px-3 py-2">{summary}</p>
            {sections.map(({ heading, paragraphs, warning }) => (
              <section className="space-y-1.5">
                <h4 className="font-semibold">{heading}</h4>
                {paragraphs.map((text) => (
                  <p className="opacity-80">{text}</p>
                ))}
                {warning && (
                  <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-amber-900 dark:text-amber-200">
                    {warning}
                  </p>
                )}
              </section>
            ))}
          </div>
        </details>
      ))}
    </div>
  );
}

export function ReleaseNotesButton() {
  const latest = releases[0].version;
  const dot = <span className="bgm-bg absolute right-0 top-0 size-1.5 rounded-full" />;
  const open = () => {
    openModal("release-notes", {
      title: "更新公告",
      content: <ReleaseNotes />,
      size: "lg",
    });
    dot.remove();
    setStorageItem(readKey, latest);
  };

  return (
    <button
      type="button"
      aria-haspopup="dialog"
      className="tg-link relative shrink-0 whitespace-nowrap px-1.5 text-xs font-medium"
      onClick={open}
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 right-full w-3 bg-gradient-to-l from-[var(--page-bg)]"
      />
      <span className="relative inline-block py-1 pr-2">
        更新公告
        {getStorageItem(readKey) !== latest && dot}
      </span>
    </button>
  );
}
