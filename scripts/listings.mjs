import { isDeepStrictEqual } from "node:util";
import ts from "typescript";

export function checkListings(apps, assets) {
  const files = new Map(assets.map(({ source, data }) => [source, Buffer.from(data).toString("utf8")]));
  files.set("sdk.d.ts", `declare module "@runtap/sdk" {
    export function defineApp<const T>(app: T): T;
    type Generated = { network: { accounts?: string[] } };
    export function openApiTool(...args: unknown[]): Generated;
    export function graphqlTool(...args: unknown[]): Generated;
  }`);
  const options = {
    noResolve: true, types: [], lib: ["lib.es2023.d.ts"], module: ts.ModuleKind.ESNext, strict: true,
  };
  const host = ts.createCompilerHost(options);
  const { readFile } = host;
  host.readFile = path => files.get(path) ?? readFile(path);
  const program = ts.createProgram([...files.keys()], options, host);
  const checker = program.getTypeChecker();
  for (const app of apps) {
    checkListing(checker, program.getSourceFile(app.files[0].source), app);
  }
}

function checkListing(checker, file, app) {
  const typeOf = symbol => symbol && checker.getTypeOfSymbol(symbol);
  const property = (object, key) => typeOf(member(object, key));

  function member(object, key) {
    const symbol = object?.getProperty(key);
    if (symbol?.declarations?.length > 1) unknown(key);
    return symbol;
  }

  function unknown(field) {
    throw new Error(`The publisher cannot determine ${field} for ${app.id}. Use literal tool names, readOnly flags, and account lists in app.ts.`);
  }

  function declaration(value, field, root = false) {
    if (!(value?.flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection)) || checker.getIndexInfosOfType(value).length) unknown(field);
    const node = value.getSymbol()?.valueDeclaration;
    if (node && (ts.isParameter(node.parent) || (!root && ts.isCallExpression(node.parent)))) unknown(field);
    for (const item of node?.properties ?? []) {
      if (ts.isSpreadAssignment(item)) declaration(checker.getTypeAtLocation(item.expression), field);
    }
    return value;
  }

  function compare(field, expected) {
    if (!isDeepStrictEqual(app[field] ?? [], expected)) {
      throw new Error(`${app.id}/integration.json ${field} must be ${JSON.stringify(expected)}, found ${JSON.stringify(app[field])}.`);
    }
  }

  const module = checker.getSymbolAtLocation(file);
  const exported = module && checker.getExportsOfModule(module).find(symbol => symbol.name === "default");
  const definition = declaration(typeOf(exported), "tools and accounts", true);
  const tools = declaration(property(definition, "tools"), "tools");
  const names = tools.getProperties().map(tool => tool.name).sort();
  if (!names.length) throw new Error(app.id + " must declare at least one tool in app.ts.");
  compare("capabilities", names);
  const accounts = property(definition, "accounts");
  const needsAccount = accounts && declaration(accounts, "accounts").getProperties().length > 0;
  const publicReads = names.filter(name => {
    const tool = declaration(property(tools, name), name);
    const read = member(tool, "readOnly");
    if (!read) return false;
    const flag = read.declarations?.[0]?.initializer;
    const value = flag ? checker.getTypeAtLocation(flag) : typeOf(read);
    if (value === checker.getFalseType()) return false;
    if (value !== checker.getTrueType()) unknown(name + ".readOnly");
    const network = property(tool, "network");
    if (!network) return !needsAccount;
    const slots = member(declaration(network, name + ".network"), "accounts");
    if (!slots) return true;
    const list = slots.declarations?.[0]?.initializer;
    if (list && ts.isArrayLiteralExpression(list) && !list.elements.some(ts.isSpreadElement)) return !list.elements.length;
    const length = property(typeOf(slots), "length")?.value;
    if (length === undefined) unknown(name + ".network.accounts");
    return length === 0;
  });
  compare("without_account", publicReads);
}
