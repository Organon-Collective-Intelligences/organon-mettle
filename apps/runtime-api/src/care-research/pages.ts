import { lookup } from "node:dns";
import { get } from "node:https";
import { load } from "cheerio";
import ipaddr from "ipaddr.js";
import robotsParser from "robots-parser";

const agent = "OrganonCareResearch";
const maxPageBytes = 750_000;

export interface PublicPage {
  url: string;
  title: string;
  text: string;
}

export function sourceUrl(value: string): URL | undefined {
  if (value.length > 2048 || !URL.canParse(value)) return;
  const url = new URL(value);
  if (url.protocol !== "https:" || url.port || url.username || url.password)
    return;
  if (
    !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(url.hostname) ||
    ipaddr.isValid(url.hostname)
  )
    return;
  url.search = "";
  url.hash = "";
  return url;
}

export function isPublicAddress(address: string) {
  const ip = ipaddr.process(address);
  return (
    ip.range() === "unicast" &&
    (ip.kind() === "ipv4" || /^[23]/i.test(ip.toString()))
  );
}

interface Download {
  status: number;
  redirect?: string;
  body: string;
}

function download(
  url: URL,
  limit: number,
  types: RegExp,
  signal: AbortSignal,
): Promise<Download> {
  return new Promise((resolve, reject) => {
    const request = get(
      url,
      {
        agent: false,
        signal,
        headers: { "User-Agent": agent },
        lookup(host, options, callback) {
          lookup(host, { all: true }, (error, addresses) => {
            if (error) return callback(error, "", 0);
            if (
              !addresses.length ||
              addresses.some(({ address }) => !isPublicAddress(address))
            ) {
              return callback(
                new Error("Source does not resolve to a public address."),
                "",
                0,
              );
            }
            // Connect to the same resolved address that was checked above.
            if (options.all) return callback(null, addresses);
            const { address, family } = addresses[0]!;
            callback(null, address, family);
          });
        },
      },
      (response) => {
        const status = response.statusCode ?? 0;
        if (status !== 200) {
          response.destroy();
          resolve({ status, redirect: response.headers.location, body: "" });
          return;
        }
        if (!types.test(response.headers["content-type"] ?? "")) {
          response.destroy();
          reject(new Error("Unsupported content type."));
          return;
        }
        let size = 0;
        const chunks: Buffer[] = [];
        response.on("error", reject);
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > limit) {
            response.destroy(new Error("Source is too large."));
            return;
          }
          chunks.push(chunk);
        });
        response.on("end", () =>
          resolve({ status, body: Buffer.concat(chunks).toString("utf8") }),
        );
      },
    );
    request.on("error", reject);
  });
}

export function readPageText(html: string, url: URL): PublicPage | undefined {
  const $ = load(html);
  const tidy = (text: string) => text.replace(/\s+/g, " ").trim();
  const title = tidy($("title").first().text()).slice(0, 160) || url.hostname;
  $(
    "script, style, noscript, nav, header, footer, aside, form, svg, iframe, [hidden]",
  ).remove();
  const main = $("main, [role=main], article").first();
  const text = (main.length ? main : $("body"))
    .find("h1,h2,h3,p,li")
    .map((_index, element) => tidy($(element).text()))
    .get()
    .filter(Boolean)
    .join("\n")
    .slice(0, 16_000);
  return text.length >= 80 ? { url: url.href, title, text } : undefined;
}

export async function readPublicPage(
  value: string,
  deadline: AbortSignal,
): Promise<PublicPage | undefined> {
  let url = sourceUrl(value);
  const signal = AbortSignal.any([deadline, AbortSignal.timeout(5000)]);
  try {
    for (let redirects = 0; url && redirects < 3; redirects++) {
      const robotsUrl = new URL("/robots.txt", url);
      const rules = await download(
        robotsUrl,
        64_000,
        /^text\/plain\b/i,
        signal,
      );
      if (rules.status !== 200 && rules.status !== 404 && rules.status !== 410)
        return;
      if (
        rules.status === 200 &&
        robotsParser(robotsUrl.href, rules.body).isAllowed(url.href, agent) ===
          false
      )
        return;
      const page = await download(
        url,
        maxPageBytes,
        /^(?:text\/html|application\/xhtml\+xml)\b/i,
        signal,
      );
      if (page.status === 200) return readPageText(page.body, url);
      if (![301, 302, 303, 307, 308].includes(page.status) || !page.redirect)
        return;
      url = sourceUrl(new URL(page.redirect, url).href);
    }
  } catch {
    // An unreachable or blocked source contributes no page evidence.
  }
}
