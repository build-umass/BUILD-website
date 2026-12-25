const htmlEntities: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeEmailHtml(text: string) {
  return text.replace(/[&<>"']/g, (character) => htmlEntities[character]);
}

export function plainEmailHtml(text: string) {
  return escapeEmailHtml(text).replace(/\r?\n/g, "<br>");
}

function formatLine(
  line: string,
  interpolate: (value: string) => string,
  interpolateHtml: (value: string) => string,
) {
  const parts = line.split(/(\*\*|<u>|<\/u>)/g);
  const stack: { index: number; tag: "strong" | "u" }[] = [];
  const tags = new Map<number, string>();
  for (let index = 1; index < parts.length; index += 2) {
    const marker = parts[index];
    const open = stack[stack.length - 1];
    if (
      (marker === "**" && open?.tag === "strong") ||
      (marker === "</u>" && open?.tag === "u")
    ) {
      stack.pop();
      tags.set(open.index, `<${open.tag}>`);
      tags.set(index, `</${open.tag}>`);
    } else if (marker !== "</u>") {
      stack.push({ index, tag: marker === "**" ? "strong" : "u" });
    }
  }
  const textParts = parts.map((part, index) =>
    tags.has(index) ? "" : interpolate(part),
  );
  return {
    text: textParts.join(""),
    html: textParts
      .map((_, index) => tags.get(index) ?? interpolateHtml(parts[index]))
      .join(""),
    formatted: tags.size > 0,
  };
}

// Parse formatting before interpolating so placeholders can only add text.
export function formatEmailBody(
  template: string,
  interpolate = (value: string) => value,
  interpolateHtml?: (value: string) => string,
) {
  const text: string[] = [];
  const html: string[] = [];
  let list = false;
  let formatted = Boolean(interpolateHtml);
  const renderHtml = interpolateHtml ?? ((value: string) => plainEmailHtml(interpolate(value)));
  for (const line of template.split(/\r?\n/)) {
    const bullet = /^\s*-\s+(.+)$/.exec(line);
    const entry = formatLine(bullet ? bullet[1] : line, interpolate, renderHtml);
    formatted ||= Boolean(bullet) || entry.formatted;
    text.push(bullet ? `- ${entry.text}` : entry.text);
    if (bullet) {
      if (!list) html.push("<ul>");
      html.push(`<li>${entry.html}</li>`);
    } else {
      if (list) html.push("</ul>");
      html.push(`${entry.html}<br>`);
    }
    list = Boolean(bullet);
  }
  if (list) html.push("</ul>");
  return formatted
    ? { text: text.join("\n"), html: html.join("") }
    : { text: interpolate(template) };
}
