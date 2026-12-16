const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium } = require("playwright-core");

const output = process.argv[2];
const origin = process.argv[3];
const read = file => fs.readFileSync(file, "utf8");
const escape = text => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

function firstAdded(entry) {
  const dates = execFileSync("git", ["log", "--diff-filter=A", "--format=%at", "--", entry], {
    encoding: "utf8"
  }).trim().split("\n");
  return Number(dates.at(-1));
}

async function build(browser) {
  fs.mkdirSync(output);
  for (const item of ["index.html", "404.html", "css", "js", "img", "attaches", "data", "robots.txt", "sitemap.xml", "static"]) {
    if (fs.existsSync(item)) fs.cpSync(item, path.join(output, item), { recursive: true });
  }

  if (!fs.existsSync("static")) return;
  const projects = [];
  const parser = await browser.newPage();
  for (const name of fs.readdirSync("static")) {
    const folder = path.join("static", name);
    const entry = path.join(folder, "index.html");
    if (name.startsWith(".") || !fs.existsSync(entry)) continue;
    const destination = path.join(output, name);
    if (fs.existsSync(destination)) throw new Error(`Reserved site path: /${name}/`);
    fs.cpSync(folder, destination, { recursive: true });

    const slug = encodeURIComponent(name);
    const { title, description } = await parser.evaluate(source => {
      const doc = new DOMParser().parseFromString(source, "text/html");
      const meta = key => doc.querySelector(`meta[name="${key}"]`)?.content.trim();
      return {
        title: meta("project-title") || doc.title.trim(),
        description: meta("project-description") || meta("description")
      };
    }, read(entry));

    const cover = ["cover.webp", "cover.png"].find(file => fs.existsSync(path.join(folder, file)));
    let preview;
    if (cover) {
      preview = `/${slug}/${cover}`;
    } else {
      const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
      const response = await page.goto(`${origin}/${slug}/`, { waitUntil: "load" });
      if (!response.ok()) throw new Error(`Cannot preview ${entry}: ${response.status()}`);
      // Allow canvas and WebGL scenes to draw their first frames.
      await page.waitForTimeout(2000);
      preview = `/img/interactive/${slug}.jpg`;
      await page.screenshot({ path: path.join(output, "img", "interactive", name + ".jpg"), quality: 85 });
      await page.close();
    }
    projects.push({
      added: firstAdded(entry),
      card: `<a class="project-card interactive-card" href="/${slug}/">
          <img src="${preview}" alt="" loading="lazy" width="1280" height="720">
          <h3 class="project-name">${escape(title || name)}</h3>
          ${description ? `<p class="project-desc">${escape(description)}</p>` : ""}
          <span>Explore <b aria-hidden="true">→</b></span>
        </a>`
    });
  }
  if (!projects.length) return;
  projects.sort((a, b) => b.added - a.added);
  const section = `<section class="section" id="interactive">
      <div class="container">
        <h2 class="section-title">Interactive</h2>
        <div class="interactive-grid">
          ${projects.map(project => project.card).join("\n          ")}
        </div>
      </div>
    </section>`;
  const html = read("index.html")
    .replace("<!-- Interactive navigation -->", '<a href="#interactive">Interactive</a>')
    .replace("<!-- Interactive projects -->", () => section);
  fs.writeFileSync(path.join(output, "index.html"), html);
}

async function main() {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH,
    args: ["--enable-unsafe-swiftshader"]
  });
  try {
    await build(browser);
  } finally {
    await browser.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
