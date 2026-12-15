// Reads web/ with the TypeScript compiler, for attacks.py. Prints JSON:
//   entries  every page, Server Action and Route Handler, and whether it reaches a check of
//            who is signed in (src/lib/auth.ts: getCurrentUser or a require*), following
//            calls and JSX components across files
//   sql      every query made from a string instead of the sql`` template (injection)
//   html     every dangerouslySetInnerHTML, and what it is given
// Run from anywhere: node verification/surface.mjs
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../web");
const ts = createRequire(path.join(WEB, "package.json"))("typescript");
const parsed = ts.parseJsonConfigFileContent(
  ts.readConfigFile(path.join(WEB, "tsconfig.json"), ts.sys.readFile).config, ts.sys, WEB);
const program = ts.createProgram(parsed.fileNames, parsed.options);
const checker = program.getTypeChecker();

const GUARDS = new Set(["getCurrentUser", "requireStaff", "requireTeacher", "requireCourseManager",
  "requireAssignmentManager", "requireProblemStaff"]);
const AUTH = path.join(WEB, "src/lib/auth.ts");
const rel = (f) => path.relative(WEB, f);

function bodyOf(d) {
  if (ts.isFunctionDeclaration(d) || ts.isArrowFunction(d) || ts.isFunctionExpression(d) || ts.isMethodDeclaration(d)) return d.body;
  if (ts.isVariableDeclaration(d) && d.initializer) {
    const init = d.initializer;
    // cache(async () => ...) and the like: the function passed in
    if (ts.isCallExpression(init) && init.arguments[0]) return bodyOf(init.arguments[0]);
    return bodyOf(init);
  }
  return undefined;
}

function resolve(node) {
  let s = checker.getSymbolAtLocation(node);
  if (s && s.flags & ts.SymbolFlags.Alias) s = checker.getAliasedSymbol(s);
  return s?.declarations ?? [];
}

const memo = new Map();
function reachesGuard(d) {
  if (memo.has(d)) return memo.get(d);
  memo.set(d, false); // a cycle reaches nothing new
  const name = d.name && ts.isIdentifier(d.name) ? d.name.text : "";
  if (d.getSourceFile().fileName === AUTH && GUARDS.has(name)) return memo.set(d, true).get(d);
  const body = bodyOf(d);
  let found = false;
  const walk = (n) => {
    if (found) return;
    const callee = ts.isCallExpression(n) ? n.expression
      : ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n) ? n.tagName : null;
    if (callee && resolve(callee).some(reachesGuard)) { found = true; return; }
    n.forEachChild(walk);
  };
  if (body) walk(body);
  memo.set(d, found);
  return found;
}

const entries = [], sql = [], html = [];
for (const sf of program.getSourceFiles()) {
  const f = sf.fileName;
  if (!f.startsWith(path.join(WEB, "src") + path.sep) || sf.isDeclarationFile) continue;

  // Queries: db.execute / tx.execute must get sql`...`; no sql.raw; pg's client.query only with a literal.
  const visit = (n) => {
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
      const method = n.expression.name.text, arg = n.arguments[0];
      const obj = n.expression.expression.getText(sf);
      if (method === "execute" && !(arg && ts.isTaggedTemplateExpression(arg) && arg.tag.getText(sf) === "sql")) {
        sql.push(`${rel(f)}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1} ${n.getText(sf).slice(0, 80)}`);
      }
      if (obj === "sql" && method === "raw") {
        sql.push(`${rel(f)}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1} sql.raw`);
      }
      if (method === "query" && arg && !ts.isStringLiteral(arg) && !ts.isNoSubstitutionTemplateLiteral(arg)) {
        sql.push(`${rel(f)}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1} ${n.getText(sf).slice(0, 80)}`);
      }
    }
    if (ts.isJsxAttribute(n) && n.name.getText(sf) === "dangerouslySetInnerHTML") {
      html.push({ at: `${rel(f)}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`, value: n.initializer?.getText(sf) ?? "" });
    }
    n.forEachChild(visit);
  };
  visit(sf);

  if (!f.startsWith(path.join(WEB, "src/app") + path.sep)) continue;
  const isAction = /^\s*["']use server["']/.test(sf.text);
  const isRoute = /\/route\.tsx?$/.test(f), isPage = /\/page\.tsx$/.test(f);
  if (!isAction && !isRoute && !isPage) continue;
  const mod = checker.getSymbolAtLocation(sf);
  if (!mod) continue;
  for (const ex of checker.getExportsOfModule(mod)) {
    if (isPage && ex.name !== "default") continue;
    let s = ex;
    if (s.flags & ts.SymbolFlags.Alias) s = checker.getAliasedSymbol(s);
    const d = s.declarations?.[0];
    if (!d || !bodyOf(d)) continue; // config exports (dynamic, metadata...)
    entries.push({ entry: `${rel(f)} ${ex.name}`, kind: isAction ? "action" : isRoute ? "route" : "page", guarded: reachesGuard(d) });
  }
}
console.log(JSON.stringify({ entries, sql, html }));
