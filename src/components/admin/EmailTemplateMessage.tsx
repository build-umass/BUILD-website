import { useId, useRef } from "react";
import { Bold, List, Underline } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatEmailBody, plainEmailHtml } from "@/lib/email-format";

const actions = [
  { name: "Bold", icon: Bold },
  { name: "Underline", icon: Underline },
  { name: "Bullets", icon: List },
] as const;
type Action = (typeof actions)[number]["name"];

export default function EmailTemplateMessage({
  value,
  onChange,
  showInterviewCode,
}: {
  value: string;
  onChange: (value: string) => void;
  showInterviewCode: boolean;
}) {
  const id = useId();
  const editor = useRef<HTMLTextAreaElement>(null);
  const preview = formatEmailBody(value);

  function format(action: Action) {
    const field = editor.current;
    if (!field) return;
    let start = field.selectionStart;
    let end = field.selectionEnd;
    let replacement: string;
    let selectionStart = start;
    let selectionEnd: number;
    if (action === "Bullets") {
      start = start === 0 ? 0 : value.lastIndexOf("\n", start - 1) + 1;
      const nextLine = value.indexOf(
        "\n",
        end > start && value[end - 1] === "\n" ? end - 1 : end,
      );
      end = nextLine < 0 ? value.length : nextLine;
      const lines = value.slice(start, end).split("\n");
      const remove = lines.every((line) => line.startsWith("- "));
      replacement = lines
        .map((line) =>
          remove ? line.slice(2) : `- ${line.replace(/^- /, "")}`,
        )
        .join("\n");
      selectionStart = replacement === "- " ? start + 2 : start;
      selectionEnd = start + replacement.length;
    } else {
      const [open, close] = action === "Bold" ? ["**", "**"] : ["<u>", "</u>"];
      const selected = value.slice(start, end);
      if (
        start >= open.length &&
        value.slice(start - open.length, start) === open &&
        value.slice(end, end + close.length) === close
      ) {
        start -= open.length;
        end += close.length;
        replacement = selected;
        selectionStart = start;
        selectionEnd = start + selected.length;
      } else {
        replacement = selected
          .split("\n")
          .map((line) =>
            line.startsWith(open) &&
            line.endsWith(close) &&
            line.length >= open.length + close.length
              ? line.slice(open.length, -close.length)
              : line || !selected
                ? `${open}${line}${close}`
                : "",
          )
          .join("\n");
        selectionStart = selected ? start : start + open.length;
        selectionEnd = selected ? start + replacement.length : selectionStart;
      }
    }
    const next = value.slice(0, start) + replacement + value.slice(end);
    if (next.length > field.maxLength) return;
    onChange(next);
    requestAnimationFrame(() => {
      field.focus();
      field.setSelectionRange(selectionStart, selectionEnd);
    });
  }

  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>Message</Label>
      {showInterviewCode && (
        <p className="text-xs text-muted-foreground">
          Place <code>{"{{code}}"}</code> on its own line to insert the
          seven-digit code, interview role, portal link, and expiration. If
          omitted, the details appear before the message.
        </p>
      )}
      <div
        role="group"
        aria-label="Message formatting"
        className="flex flex-wrap gap-1"
      >
        {actions.map(({ name, icon: Icon }) => (
          <Button
            key={name}
            type="button"
            size="sm"
            variant="outline"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => format(name)}
          >
            <Icon data-icon="inline-start" aria-hidden="true" />
            {name}
          </Button>
        ))}
      </div>
      <Textarea
        id={id}
        ref={editor}
        required
        rows={10}
        maxLength={20000}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      <details className="rounded-md border px-3 py-2">
        <summary className="cursor-pointer text-sm font-medium">
          Preview formatting
        </summary>
        <div
          className="mt-3 break-words text-sm [&_ul]:list-disc [&_ul]:pl-5"
          dangerouslySetInnerHTML={{
            __html: preview.html ?? plainEmailHtml(preview.text),
          }}
        />
      </details>
    </div>
  );
}
