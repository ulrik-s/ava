/**
 * Schemat för agentkedjans flöde (`tooling/agents/flow.yaml`). Formen
 * valideras här; att flödet hänger ihop (mål finns, etiketter unika …) i
 * `load.ts`.
 */
import { z } from "zod";

/** Vem som får göra en övergång eller sätta en flagga. */
const actorSchema = z.enum(["ulrik", "any"]);

/** `4h` eller `7d`. */
const durationSchema = z.string().regex(/^\d+[hd]$/, "skriv t.ex. 4h eller 7d");

const colorSchema = z.string().regex(/^[0-9a-f]{6}$/, "sex hexsiffror utan #");

const timeoutSchema = z.object({
  after: durationSchema,
  /** Tillståndet saken flyttas till. Saknas för flaggor: då tas flaggan bort. */
  to: z.string().optional(),
  /** Hoppa över timeouten om villkoret gäller. */
  unless: z.enum(["open_pr"]).optional(),
  comment: z.string(),
});

const transitionSchema = z.object({
  to: z.string(),
  by: actorSchema.default("any"),
  /** Övergången kräver Ulrik när saken bär den här flaggan. */
  unless_flag: z.string().optional(),
});

const stateSchema = z.object({
  label: z.string().nullable(),
  color: colorSchema.optional(),
  description: z.string(),
  agent: z.string().nullable(),
  /** Starta agenten när saken går in i tillståndet (standard: ja). */
  dispatch: z.boolean().default(true),
  /** Starta inte agenten så länge saken har öppna GitHub-beroenden (blocked by); starta den när sista stängs. */
  wait_for_blockers: z.boolean().default(false),
  /**
   * En kö: sakerna väntar här på sin tur, ibland i dagar. Hälsokontrollen larmar
   * då inte per sak utan en gång för kön, när inget lämnat den på `stuck_after`.
   */
  queue: z.boolean().default(false),
  /**
   * Saken väntar på en annan sak (dubbletten på originalet): agenten agerar först
   * när den andra är klar. Hälsokontrollen larmar då inte för att den står still,
   * och statussidan visar den som att den följer originalet.
   */
  waits: z.boolean().default(false),
  transitions: z.array(transitionSchema).default([]),
  /** Mål som nekas härifrån för ALLA, även Ulrik; `comment` säger varför och vad man gör i stället. */
  refuse: z.object({ to: z.array(z.string()).min(1), comment: z.string() }).optional(),
  timeout: timeoutSchema.optional(),
});

const flagSchema = z.object({
  color: colorSchema,
  description: z.string(),
  by: actorSchema.default("any"),
  timeout: timeoutSchema.optional(),
});

const machineSchema = z.object({
  repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/),
  items: z.enum(["issues", "pulls"]),
  description: z.string(),
  start: z.string(),
  states: z.record(z.string(), stateSchema),
  flags: z.record(z.string(), flagSchema).default({}),
});

const routineSchema = z.object({
  name: z.string(),
  prompt: z.string(),
  trigger_id: z.string().regex(/^trig_\w+$/),
  events: z.array(z.string()).default([]),
  /**
   * Högst så många starter av rutinen per låsfönster och klockkörning (#1837),
   * aldrig två för samma sak. 1 för loopar som tar alla saker i en körning;
   * fler bara för en loop som själv tar en sak åt gången med en push (L4).
   */
  parallel: z.number().int().min(1).max(5).default(1),
  /**
   * Låsfönstret i minuter. En körning tar bara det som låg i kön när den startade,
   * så det som kommer senare i fönstret väntar på nästa schemalagda körning. Kort
   * för loopar där en extra körning kostar lite (L3), långt för L4 (#1837).
   */
  lock_minutes: z.number().int().min(1).max(60).default(15),
});

export const flowSchema = z.object({
  version: z.literal(1),
  ulrik: z.string(),
  machines: z.record(z.string(), machineSchema),
  routines: z.record(z.string(), routineSchema),
  ci: z.object({ hang_minutes: z.number().int().positive() }),
  /**
   * Knuffen: står en sak längre än `after` i ett tillstånd vars agent startas
   * (dispatch), startar klockan agenten igen — en gång per `after`. Täcker
   * missade händelser och agenter som kraschat. Saker med någon av
   * `skip_flags` väntar på en människa och knuffas inte.
   */
  nudge: z.object({ after: durationSchema, skip_flags: z.array(z.string()).default([]) }),
  /** Inkorgen: ett issue i kodrepot utan arbetsorder-flagga flyttas till intaget efter `grace`. */
  inbox: z.object({ grace: durationSchema }),
  /** Hälsokontrollen: en sak som stått så här länge trots knuffar larmar. */
  health: z.object({ stuck_after: durationSchema }),
  /** Automatisk tagg: högst en per `every`, bara med ändringar av de här typerna. */
  release: z.object({ every: durationSchema, types: z.array(z.string()) }),
  /**
   * Outlook-tillägget: ändrar en release någon av filerna i `paths` påminner
   * statussidan om att uppdatera tillägget i admin center med `manifest_url`.
   */
  addin: z.object({ manifest_url: z.url(), paths: z.array(z.string()).min(1) }),
});

/** Hela flödet, validerat. */
export type Flow = z.infer<typeof flowSchema>;
/** En tillståndsmaskin: intaget, kod-issues eller PR:er. */
export type Machine = Flow["machines"][string];
/** En rutin (schemalagd agent). */
export type Routine = Flow["routines"][string];
/** Ett tillstånd i en maskin. */
export type State = Machine["states"][string];
/** Inställningen för påminnelsen om Outlook-tillägget (se flowSchema). */
export type AddinSettings = Flow["addin"];
/** Knuffen (se flowSchema). */
export type Nudge = Flow["nudge"];
/** En timeout på ett tillstånd eller en flagga. */
export type Timeout = NonNullable<State["timeout"]>;
