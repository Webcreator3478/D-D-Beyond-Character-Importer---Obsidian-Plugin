import {
	App,
	Modal,
	Notice,
	normalizePath,
	Plugin,
	PluginSettingTab,
	requestUrl,
	Setting,
	TFile,
} from "obsidian";

interface DnDBeyondImporterSettings {
	outputFolder: string;
	includeSpells: boolean;
	includeEquipment: boolean;
	includeFeatures: boolean;
	includeBackstory: boolean;
	// 5etools integration (disabled by default)
	fiveEtoolsEnabled: boolean;
	fiveEtoolsBaseUrl: string;
}

interface HPState {
	max: number;
	current: number;
	temp: number;
	dsS: number;
	dsF: number;
	log: string[];
}

interface DiceRoll {
	die: string;
	result: number;
	modifier: number;
	label: string;
	timestamp: string;
}

interface CharacterAction {
	name: string;
	attackBonus: number | null;
	damageDice: string | null;
	damageBonus: number;
	range: string;
	notes: string;
	isSpell: boolean;
	// Set for weapons: lets the Interactive Sheet show or hide the attack when the
	// item is equipped / unequipped, without fetching from D&D Beyond again.
	itemKey?: string;
}

// ─── Typed interfaces for D&D Beyond API response ─────────────────────────────

interface DdbStat {
	id: number;
	value: number | null;
}

interface DdbModifier {
	type: string;
	subType: string;
	friendlySubtypeName?: string;
	value?: number | null;
	fixedValue?: number | null;
	id?: number | string;
	entityId?: number | null;
	entityTypeId?: number | null;
	isGranted?: boolean;
}

interface DdbModifiers {
	class?: DdbModifier[];
	race?: DdbModifier[];
	background?: DdbModifier[];
	feat?: DdbModifier[];
	item?: DdbModifier[];
	condition?: DdbModifier[];
}

interface DdbHigherLevel {
	level?: number;
	typeId?: number;
	dice?: { diceString?: string | null } | null;
}

interface DdbSpellModifier {
	type?: string;
	subType?: string;
	die?: { diceString?: string | null } | null;
	atHigherLevels?: { higherLevelDefinitions?: DdbHigherLevel[] } | null;
}

interface DdbRange {
	rangeValue?: number | null;
	origin?: string | null;
}

// Spells, feats and racial traits.
interface DdbDefinition {
	name?: string;
	description?: string;
	level?: number;
	school?: string;
	activation?: { activationTime?: number; activationType?: number };
	range?: DdbRange | null;
	concentration?: boolean;
	requiresAttackRoll?: boolean;
	requiresSavingThrow?: boolean;
	saveDcAbilityId?: number | null;
	scaleType?: string | null;
	modifiers?: DdbSpellModifier[];
	conditions?: Array<{ conditionId?: number }>;
	tags?: string[];
	atHigherLevels?: { additionalAttacks?: unknown[]; higherLevelDefinitions?: DdbHigherLevel[] } | null;
}

// Inventory items. Note: for items `range` / `longRange` are plain numbers.
interface DdbItemDefinition {
	name?: string;
	description?: string;
	armorClass?: number | null;
	armorTypeId?: number | null;
	weight?: number | null;
	bundleSize?: number | null;
	filterType?: string;
	type?: string;
	baseItemId?: number | null;
	categoryId?: number | null;
	attackType?: number | null;
	damage?: { diceString?: string | null; fixedValue?: number | null } | null;
	damageType?: string | null;
	range?: number | null;
	longRange?: number | null;
	properties?: Array<{ name?: string }> | null;
	weaponBehaviors?: unknown[] | null;
	grantedModifiers?: DdbModifier[] | null;
}

interface DdbSpell {
	definition?: DdbDefinition;
	prepared?: boolean;
}

interface DdbClassSpell {
	spells?: DdbSpell[];
}

interface DdbInventoryItem {
	definition?: DdbItemDefinition;
	equipped?: boolean;
	quantity?: number;
}

interface DdbCustomItem {
	name?: string;
	quantity?: number;
	weight?: number | null;
}

interface DdbRacialTrait {
	definition?: DdbDefinition;
}

interface DdbFeat {
	definition?: DdbDefinition;
}

interface DdbClassFeature {
	definition?: { name?: string; description?: string; requiredLevel?: number };
}

interface DdbRace {
	fullName?: string;
	baseName?: string;
	weightSpeeds?: { normal?: { walk?: number } };
	racialTraits?: DdbRacialTrait[];
}

interface DdbSpellRules {
	levelSpellSlots?: number[][] | null;
	multiClassSpellSlotDivisor?: number | null;
	multiClassSpellSlotRounding?: number | null;
}

interface DdbClassDefinition {
	name?: string;
	canCastSpells?: boolean;
	spellCastingAbilityId?: number | null;
	spellRules?: DdbSpellRules | null;
}

interface DdbClass {
	level?: number;
	definition?: DdbClassDefinition;
	subclassDefinition?: DdbClassDefinition | null;
	classFeatures?: DdbClassFeature[];
	stats?: DdbStat[];
	overrideStats?: DdbStat[];
	bonusStats?: DdbStat[];
	modifiers?: DdbModifiers;
}

interface DdbBackground {
	definition?: { name?: string };
}

interface DdbTraits {
	personalityTraits?: string;
	ideals?: string;
	bonds?: string;
	flaws?: string;
	appearance?: string;
}

interface DdbNotes {
	backstory?: string;
	personalityTraits?: string;
	allies?: string;
	enemies?: string;
	otherNotes?: string;
}

// The API returns { level, used, available }; max is computed from the class
// spell table. Notes restored after a restart carry { level, max, used }.
interface DdbSpellSlot {
	level?: number;
	used?: number;
	max?: number;
	available?: number;
}

interface DdbCurrencies {
	cp?: number;
	sp?: number;
	ep?: number;
	gp?: number;
	pp?: number;
}

// Attack-like actions granted by race / class / feats (e.g. Tortle Claws).
interface DdbAction {
	name?: string;
	abilityModifierStatId?: number | null;
	attackSubtype?: number | null;
	attackTypeRange?: number | null;
	damageTypeId?: number | null;
	isProficient?: boolean;
	dice?: { diceString?: string | null } | null;
}

interface DdbActions {
	race?: DdbAction[] | null;
	class?: DdbAction[] | null;
	feat?: DdbAction[] | null;
	background?: DdbAction[] | null;
	item?: DdbAction[] | null;
}

interface DdbCharacter {
	id: number;
	name?: string;
	avatarUrl?: string;
	currentXp?: number;
	alignmentId?: number;
	baseHitPoints?: number;
	bonusHitPoints?: number;
	overrideHitPoints?: number;
	removedHitPoints?: number;
	temporaryHitPoints?: number;
	race?: DdbRace;
	classes?: DdbClass[];
	stats?: DdbStat[];
	overrideStats?: DdbStat[];
	bonusStats?: DdbStat[];
	modifiers?: DdbModifiers;
	background?: DdbBackground;
	inventory?: DdbInventoryItem[];
	customItems?: DdbCustomItem[];
	actions?: DdbActions | null;
	feats?: DdbFeat[];
	traits?: DdbTraits;
	currencies?: DdbCurrencies;
	classSpells?: DdbClassSpell[];
	spells?: Record<string, DdbSpell[]>;
	spellSlots?: DdbSpellSlot[] | Record<string, DdbSpellSlot>;
	notes?: DdbNotes;
}

interface DdbApiResponse {
	data?: DdbCharacter;
}

// Values already computed at import time. The Interactive Sheet prefers these over
// re-deriving AC/initiative, because after an Obsidian restart the cached character
// is rebuilt from frontmatter and no longer has modifiers/inventory to compute from.
interface CachedDerived {
	ac?: number;
	initiative?: number;
}

const DEFAULT_SETTINGS: DnDBeyondImporterSettings = {
	outputFolder: "Characters",
	includeSpells: true,
	includeEquipment: true,
	includeFeatures: true,
	includeBackstory: true,
	fiveEtoolsEnabled: false,
	fiveEtoolsBaseUrl: "https://5e.tools",
};

// D&D Beyond entity type ids used on proficiency modifiers.
const ET_SKILL = 1958004211;
const ET_ARMOR = 174869515;
const ET_WEAPON_CATEGORY = 660121713;
const ET_WEAPON = 1782728300;

const ABILITY_KEYS = ["str", "dex", "con", "int", "wis", "cha"];

// ─── Data helpers ─────────────────────────────────────────────────────────────

function modStr(score: number): string {
	const mod = Math.floor((score - 10) / 2);
	return mod >= 0 ? `+${mod}` : `${mod}`;
}

function signed(n: number): string {
	return n >= 0 ? `+${n}` : `${n}`;
}

function abilityMod(score: number | undefined): number {
	return Math.floor(((score ?? 10) - 10) / 2);
}

function profBonus(level: number): number {
	return Math.ceil(level / 4) + 1;
}

function slugify(s: string | undefined | null): string {
	return (s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function ordinal(n: number): string {
	const names = ["0th", "1st", "2nd", "3rd"];
	return names[n] ?? `${n}th`;
}

// Key used to remember whether an item is equipped in the Interactive Sheet.
function itemKeyOf(name: string | undefined): string {
	return (name ?? "unknown").toLowerCase().replace(/\s+/g, "-");
}

function getStatValue(
	stats: DdbStat[],
	overrides: DdbStat[],
	bonuses: DdbStat[],
	id: number
): number {
	const base = stats.find((s) => s.id === id)?.value ?? 10;
	const override = overrides.find((s) => s.id === id)?.value;
	if (override != null) return override;
	const bonus = bonuses
		.filter((b) => b.id === id)
		.reduce((acc, b) => acc + (b.value ?? 0), 0);
	return (base ?? 10) + bonus;
}

/**
 * Returns every modifier granted to a character from all sources:
 * class, race, background, feats, and equipped/attuned items.
 * Use this instead of re-building the spread in every function.
 */
function getAllModifiers(char: DdbCharacter): DdbModifier[] {
	return [
		...(char.modifiers?.class ?? []),
		...(char.modifiers?.race ?? []),
		...(char.modifiers?.background ?? []),
		...(char.modifiers?.feat ?? []),
		...(char.modifiers?.item ?? []),
	];
}

// Advantage/disadvantage on a saving throw or skill check. Checks both the
// specific subType (e.g. "perception") and the broad subType D&D Beyond uses
// for blanket grants (e.g. "saving-throws" / "ability-checks"). Per 5e rules,
// if a creature has both advantage and disadvantage on the same roll they
// cancel out, so that case resolves to "none" — same as having neither.
// Every roll always resolves to one of the three states; nothing is ever
// "no status" — it's an explicit import of what D&D Beyond reports.
type AdvState = "advantage" | "disadvantage" | "none";

function getAdvantageState(allMods: DdbModifier[], subType: string, broadSubType: string): AdvState {
	const hasAdv = allMods.some((m) => m.type === "advantage" && (m.subType === subType || m.subType === broadSubType));
	const hasDis = allMods.some((m) => m.type === "disadvantage" && (m.subType === subType || m.subType === broadSubType));
	if (hasAdv && hasDis) return "none";
	if (hasAdv) return "advantage";
	if (hasDis) return "disadvantage";
	return "none";
}

// Always renders a marker — every roll has an explicit imported status,
// including "none", not just the advantage/disadvantage cases.
function formatAdvMarkerMd(advState: AdvState): string {
	if (advState === "advantage") return ` <span style="color:#22c55e;font-weight:700;">▲A</span>`;
	if (advState === "disadvantage") return ` <span style="color:#ef4444;font-weight:700;">▼D</span>`;
	return ` <span style="color:#9ca3af;">–N</span>`;
}

function calcHP(char: DdbCharacter, conScore: number, totalLevel: number, allMods: DdbModifier[]): { max: number; current: number; temp: number } {
	const base = char.baseHitPoints ?? 0;
	const bonus = char.bonusHitPoints ?? 0;
	const override = char.overrideHitPoints;
	const removedHp = char.removedHitPoints ?? 0;
	const temp = char.temporaryHitPoints ?? 0;
	const conMod = Math.floor((conScore - 10) / 2);
	// Per-level HP bonuses (Tough feat +2/level, Dwarven Toughness +1/level, etc.)
	const hpPerLevel = allMods
		.filter((m) => m.type === "bonus" && m.subType === "hit-points-per-level" && m.value != null)
		.reduce((sum, m) => sum + (m.value ?? 0), 0);
	// Flat HP bonuses
	const flatHp = allMods
		.filter((m) => m.type === "bonus" && m.subType === "hit-points" && m.value != null)
		.reduce((sum, m) => sum + (m.value ?? 0), 0);
	// If the user has manually overridden HP in D&D Beyond we use that value as-is.
	// This intentionally skips Con-mod scaling, Tough/Dwarven Toughness bonuses, and
	// flatHp — the override is the user's explicit total, not a base to add on top of.
	const max = override != null ? override : base + bonus + conMod * totalLevel + hpPerLevel * totalLevel + flatHp;
	return { max, current: max - removedHp, temp };
}

function calcLevel(classes: DdbClass[]): number {
	return classes.reduce((sum, c) => sum + (c.level ?? 0), 0);
}

function calcAC(char: DdbCharacter, dexScore: number, allStats: Record<number, number>, allMods: DdbModifier[]): number {
	const dexMod = Math.floor((dexScore - 10) / 2);
	const conMod = Math.floor(((allStats[3] ?? 10) - 10) / 2);
	const wisMod = Math.floor(((allStats[5] ?? 10) - 10) / 2);
	let bestAC = 10 + dexMod;
	let shieldBonus = 0;
	let wearingArmor = false;
	for (const item of char.inventory ?? []) {
		const def = item.definition;
		if (!def || !item.equipped) continue;
		if (def.armorClass) {
			if (def.armorTypeId === 4) {
				shieldBonus = Math.max(shieldBonus, def.armorClass);
			} else {
				wearingArmor = true;
				const addDex = def.armorTypeId !== 3;
				const maxDex = def.armorTypeId === 2 ? 2 : 999;
				const ac = def.armorClass + (addDex ? Math.min(dexMod, maxDex) : 0);
				if (ac > bestAC) bestAC = ac;
			}
		}
	}
	// Natural armor / "set" AC while unarmored (Tortle, Lizardfolk, Draconic
	// Resilience, Warforged, ...). D&D Beyond models these as race/class modifiers:
	//   set    unarmored-armor-class   value N  → AC = 10 + N (+ DEX, see below)
	//   set    ac-max-dex-modifier     value M  → DEX contribution capped at M
	//   ignore unarmored-dex-ac-bonus           → DEX contribution is dropped entirely
	// Tortle Natural Armor, for example, is set=7, max-dex=0, ignore-dex → AC 17 flat.
	if (!wearingArmor) {
		const ignoreUnarmoredDex = allMods.some(
			(m) => m.type === "ignore" && m.subType === "unarmored-dex-ac-bonus"
		);
		const maxDexMod = allMods.find(
			(m) => m.type === "set" && m.subType === "ac-max-dex-modifier" && m.value != null
		)?.value;
		for (const m of allMods) {
			if (m.type === "set" && m.subType === "unarmored-armor-class" && m.value != null) {
				const dexPart = ignoreUnarmoredDex
					? 0
					: maxDexMod != null ? Math.min(dexMod, maxDexMod) : dexMod;
				bestAC = Math.max(bestAC, 10 + m.value + dexPart);
			}
		}
	}
	// Unarmored defense: Barbarian (10+DEX+CON), Monk (10+DEX+WIS).
	// Shields are NOT armor (armorTypeId 4 is tracked separately as shieldBonus), so
	// wearingArmor stays false when only a shield is equipped — allowing unarmored
	// defense to apply. The shield bonus is still added at the end either way.
	if (!wearingArmor) {
		for (const m of allMods) {
			if (m.subType === "unarmored-defense-constitution")
				bestAC = Math.max(bestAC, 10 + dexMod + conMod);
			if (m.subType === "unarmored-defense-wisdom")
				bestAC = Math.max(bestAC, 10 + dexMod + wisMod);
		}
	}
	// Flat AC bonuses: Defense fighting style (+1), feats, magic items, etc.
	for (const m of allMods) {
		if (m.type === "bonus" && m.subType === "armor-class" && m.value != null)
			bestAC += m.value;
	}
	return bestAC + shieldBonus;
}

// Initiative = DEX mod + any initiative bonuses (Alert, etc.) + proficiency
// (if granted) or, for the 2014 wording only, Jack of All Trades.
function calcInitiative(char: DdbCharacter, dexScore: number, pb: number, allMods: DdbModifier[]): number {
	let init = Math.floor((dexScore - 10) / 2);

	// Explicit initiative bonuses, e.g. 2014 Alert (+5).
	let foundInitBonus = false;
	for (const m of allMods) {
		if (m.type === "bonus" && m.subType === "initiative") {
			const v = m.value ?? m.fixedValue;
			if (v != null) {
				init += v;
				foundInitBonus = true;
			}
		}
	}

	// Proficiency / expertise in initiative, otherwise Jack of All Trades.
	const initExpertise = allMods.some((m) => m.type === "expertise" && m.subType === "initiative");
	const initProf = allMods.some((m) => m.type === "proficiency" && m.subType === "initiative");
	const initHalf = allMods.some((m) => m.type === "half-proficiency" && m.subType === "initiative");
	if (initExpertise) init += pb * 2;
	else if (initProf) init += pb;
	else if (initHalf) init += Math.floor(pb / 2);
	else if (allMods.some((m) => m.type === "half-proficiency" && m.subType === "ability-checks")) {
		// Jack of All Trades has two wordings. The 2014 text covers any check that
		// doesn't already use your proficiency bonus, so it applies to a plain DEX
		// initiative roll. The 2024 text only covers checks that use a skill
		// proficiency you lack ("... that uses a skill proficiency you lack"), and a
		// plain initiative roll uses no skill, so D&D Beyond does not add it.
		// Both versions share the same modifier, so tell them apart by the feature text.
		let joatDescription = "";
		for (const cls of char.classes ?? []) {
			for (const feature of cls.classFeatures ?? []) {
				if (feature.definition?.name === "Jack of All Trades") {
					joatDescription = feature.definition.description ?? "";
				}
			}
		}
		const skillOnly = /skill proficiency/i.test(joatDescription);
		if (!skillOnly) init += Math.floor(pb / 2);
	}

	// 2024 Alert adds the proficiency bonus to initiative. If D&D Beyond didn't
	// expose that as an explicit initiative modifier, fall back on the feat text.
	if (!foundInitBonus) {
		const alert = (char.feats ?? []).find((f) => f.definition?.name === "Alert");
		if (alert && /proficiency bonus/i.test(alert.definition?.description ?? "")) init += pb;
	}
	return init;
}

function alignmentName(id: number): string {
	const map: Record<number, string> = {
		1: "Lawful Good", 2: "Neutral Good", 3: "Chaotic Good",
		4: "Lawful Neutral", 5: "True Neutral", 6: "Chaotic Neutral",
		7: "Lawful Evil", 8: "Neutral Evil", 9: "Chaotic Evil",
	};
	return map[id] ?? "Unaligned";
}

function activationTypeName(id: number): string {
	const map: Record<number, string> = {
		1: "Action", 2: "No Action", 3: "Bonus Action",
		4: "Reaction", 6: "Minute(s)", 7: "Hour(s)",
	};
	return map[id] ?? "Action";
}

function stripHtml(html: string): string {
	return html
		.replace(/<br\s*\/?>/gi, "\n")
		.replace(/<\/p>/gi, "\n\n")
		.replace(/<\/li>/gi, "\n")
		.replace(/<li>/gi, "- ")
		.replace(/<[^>]+>/g, "")
		// D&D Beyond inline tags such as [rules]D20 Test[/rules] or [condition]prone[/condition]
		.replace(/\[\/?(?:rules|condition|spell|action|skill|sense|damage|wprop|magicitem|monster|item|weapon|armor|language|tool|source|vehicle|object|race|class|feat|background|bonus)\]/gi, "")
		.replace(/&amp;/g, "&")
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&nbsp;/g, " ")
		.replace(/&quot;/g, '"')
		.replace(/&rsquo;|&lsquo;/g, "'")
		.replace(/&rdquo;|&ldquo;/g, '"')
		.replace(/&mdash;/g, "—")
		.replace(/&ndash;/g, "–")
		.trim();
}

function extractCharacterId(url: string): string | null {
	const match = url.match(/\/characters\/(\d+)/);
	if (match) return match[1];
	if (/^\d+$/.test(url.trim())) return url.trim();
	return null;
}

// ─── Derived-value helpers (skills, proficiencies, spellcasting, slots, ...) ──

const SKILL_DEFS = [
	{ name: "Acrobatics", stat: "dex", key: "acrobatics" },
	{ name: "Animal Handling", stat: "wis", key: "animal-handling" },
	{ name: "Arcana", stat: "int", key: "arcana" },
	{ name: "Athletics", stat: "str", key: "athletics" },
	{ name: "Deception", stat: "cha", key: "deception" },
	{ name: "History", stat: "int", key: "history" },
	{ name: "Insight", stat: "wis", key: "insight" },
	{ name: "Intimidation", stat: "cha", key: "intimidation" },
	{ name: "Investigation", stat: "int", key: "investigation" },
	{ name: "Medicine", stat: "wis", key: "medicine" },
	{ name: "Nature", stat: "int", key: "nature" },
	{ name: "Perception", stat: "wis", key: "perception" },
	{ name: "Performance", stat: "cha", key: "performance" },
	{ name: "Persuasion", stat: "cha", key: "persuasion" },
	{ name: "Religion", stat: "int", key: "religion" },
	{ name: "Sleight of Hand", stat: "dex", key: "sleight-of-hand" },
	{ name: "Stealth", stat: "dex", key: "stealth" },
	{ name: "Survival", stat: "wis", key: "survival" },
];

interface SkillResult {
	name: string;
	key: string;
	stat: string;
	bonus: number;
	prof: boolean;
	expertise: boolean;
	half: boolean;
	adv: AdvState;
	passive: number;
}

// Skill bonuses including Jack of All Trades (half proficiency on checks you are
// not proficient in) and passive scores (10 + bonus, ±5 for advantage/disadvantage).
function computeSkills(char: DdbCharacter, stats: Record<string, number>, pb: number): SkillResult[] {
	const allMods = getAllModifiers(char);
	const jack = allMods.some((m) => m.type === "half-proficiency" && m.subType === "ability-checks");
	return SKILL_DEFS.map((skill) => {
		const base = abilityMod(stats[skill.stat]);
		const expertise = allMods.some((m) => m.type === "expertise" && m.subType === skill.key);
		const prof = allMods.some((m) => m.type === "proficiency" && m.subType === skill.key);
		const half = !expertise && !prof && jack;
		let bonus = base;
		if (expertise) bonus += pb * 2;
		else if (prof) bonus += pb;
		else if (half) bonus += Math.floor(pb / 2);
		const adv = getAdvantageState(allMods, skill.key, "ability-checks");
		const passiveBonus = allMods
			.filter((m) => m.type === "bonus" && m.subType === `passive-${skill.key}`)
			.reduce((sum, m) => sum + (m.value ?? m.fixedValue ?? 0), 0);
		const advShift = adv === "advantage" ? 5 : adv === "disadvantage" ? -5 : 0;
		return {
			name: skill.name,
			key: skill.key,
			stat: skill.stat,
			bonus,
			prof,
			expertise,
			half,
			adv,
			passive: 10 + bonus + passiveBonus + advShift,
		};
	});
}

interface ProficiencyLists {
	languages: string[];
	armor: string[];
	weapons: string[];
	tools: string[];
}

// Classifies proficiency modifiers by D&D Beyond entity type, so single weapons
// ("Scimitar") and instruments / kits ("Lyre") are found, not only categories.
function collectProficiencies(char: DdbCharacter): ProficiencyLists {
	const allMods = getAllModifiers(char);
	const nameOf = (m: DdbModifier): string => m.friendlySubtypeName ?? m.subType;
	const unique = (arr: string[]): string[] => [...new Set(arr.filter(Boolean))];
	const languages: string[] = [];
	const armor: string[] = [];
	const weapons: string[] = [];
	const tools: string[] = [];
	for (const m of allMods) {
		if (m.type === "language") {
			languages.push(nameOf(m));
			continue;
		}
		if (m.type !== "proficiency") continue;
		if (m.entityTypeId === ET_SKILL) continue;
		if (m.subType.endsWith("saving-throws")) continue;
		if (m.entityTypeId === ET_ARMOR || m.subType.includes("armor") || m.subType.includes("shield")) {
			armor.push(nameOf(m));
		} else if (m.entityTypeId === ET_WEAPON_CATEGORY || m.entityTypeId === ET_WEAPON || m.subType.includes("weapon")) {
			weapons.push(nameOf(m));
		} else if (m.entityTypeId != null || m.subType.includes("tool") || m.subType.includes("kit") || m.subType.includes("supplies")) {
			tools.push(nameOf(m));
		}
	}
	return { languages: unique(languages), armor: unique(armor), weapons: unique(weapons), tools: unique(tools) };
}

function isWeaponProficient(def: DdbItemDefinition, allMods: DdbModifier[]): boolean {
	const profs = allMods.filter((m) => m.type === "proficiency");
	for (const m of profs) {
		if (m.subType === "simple-weapons" && def.categoryId === 1) return true;
		if (m.subType === "martial-weapons" && def.categoryId === 2) return true;
		if (m.entityTypeId === ET_WEAPON && m.entityId != null && m.entityId === def.baseItemId) return true;
		if (m.subType === slugify(def.type) || m.subType === slugify(def.name)) return true;
	}
	// Homebrew / uncategorised weapons: nothing to check against, so assume proficient.
	return def.categoryId == null && def.baseItemId == null;
}

interface Spellcasting {
	abilityKey: string;
	mod: number;
	dc: number;
	attack: number;
}

function computeSpellcasting(char: DdbCharacter, stats: Record<string, number>, pb: number): Spellcasting | null {
	let abilityId: number | null = null;
	for (const c of char.classes ?? []) {
		const id = c.subclassDefinition?.spellCastingAbilityId ?? c.definition?.spellCastingAbilityId ?? null;
		if (id != null) {
			abilityId = id;
			break;
		}
	}
	if (abilityId == null) return null;
	const abilityKey = ABILITY_KEYS[abilityId - 1];
	if (!abilityKey) return null;
	const mod = abilityMod(stats[abilityKey]);
	const allMods = getAllModifiers(char);
	const bonusOf = (subType: string): number =>
		allMods
			.filter((m) => m.type === "bonus" && m.subType === subType)
			.reduce((sum, m) => sum + (m.value ?? m.fixedValue ?? 0), 0);
	return {
		abilityKey,
		mod,
		dc: 8 + pb + mod + bonusOf("spell-save-dc"),
		attack: pb + mod + bonusOf("spell-attacks"),
	};
}

function pickSpellRules(c: DdbClass): DdbSpellRules | null {
	const has = (r: DdbSpellRules | null | undefined): r is DdbSpellRules =>
		!!r && Array.isArray(r.levelSpellSlots) && r.levelSpellSlots.some((row) => row.some((n) => n > 0));
	const sub = c.subclassDefinition?.spellRules;
	if (has(sub)) return sub;
	const base = c.definition?.spellRules;
	if (has(base)) return base;
	return null;
}

// Maximum spell slots per level (index 0 = level 1) from the class spell table.
function computeSlotMaxes(char: DdbCharacter): number[] | null {
	const casters: Array<{ cls: DdbClass; rules: DdbSpellRules }> = [];
	for (const c of char.classes ?? []) {
		const rules = pickSpellRules(c);
		if (rules) casters.push({ cls: c, rules });
	}
	if (!casters.length) return null;
	const rowFor = (rules: DdbSpellRules, level: number): number[] => {
		const table = rules.levelSpellSlots ?? [];
		const row = table[Math.min(Math.max(level, 0), table.length - 1)] ?? [];
		return row.slice(0, 9);
	};
	if (casters.length === 1) return rowFor(casters[0].rules, casters[0].cls.level ?? 0);
	// Multiclass: combine caster levels (Warlock pact slots are separate and skipped).
	const combinable = casters.filter((c) => c.cls.definition?.name !== "Warlock");
	const pool = combinable.length ? combinable : casters;
	let casterLevel = 0;
	for (const { cls, rules } of pool) {
		const divisor = rules.multiClassSpellSlotDivisor && rules.multiClassSpellSlotDivisor > 0 ? rules.multiClassSpellSlotDivisor : 1;
		const raw = (cls.level ?? 0) / divisor;
		casterLevel += rules.multiClassSpellSlotRounding === 2 ? Math.ceil(raw) : Math.floor(raw);
	}
	const tableOwner = pool.find((c) => (c.rules.multiClassSpellSlotDivisor ?? 1) === 1) ?? pool[0];
	return rowFor(tableOwner.rules, casterLevel);
}

function getSpellSlots(char: DdbCharacter): Array<{ level: number; max: number; used: number }> {
	const raw = char.spellSlots;
	const existing: DdbSpellSlot[] = Array.isArray(raw) ? raw : raw ? Object.values<DdbSpellSlot>(raw) : [];
	const usedAt = (lvl: number): number => existing.find((s) => s.level === lvl)?.used ?? 0;
	const maxes = computeSlotMaxes(char);
	if (maxes) {
		return maxes
			.map((max, i) => ({ level: i + 1, max, used: Math.min(usedAt(i + 1), max) }))
			.filter((s) => s.max > 0);
	}
	// Restored from frontmatter after a restart: entries already carry max.
	return existing
		.filter((s) => (s.max ?? 0) > 0)
		.map((s) => ({ level: s.level ?? 0, max: s.max ?? 0, used: s.used ?? 0 }));
}

function getClassFeatureList(char: DdbCharacter): Array<{ className: string; level: number; features: Array<{ name: string; description: string }> }> {
	const out: Array<{ className: string; level: number; features: Array<{ name: string; description: string }> }> = [];
	for (const c of char.classes ?? []) {
		const level = c.level ?? 0;
		const seen = new Set<string>();
		const features: Array<{ name: string; description: string }> = [];
		for (const f of c.classFeatures ?? []) {
			const def = f.definition;
			const name = def?.name;
			if (!def || !name) continue;
			if ((def.requiredLevel ?? 1) > level) continue;
			if (/ Subclass$/i.test(name)) continue;
			if (seen.has(name)) continue;
			seen.add(name);
			features.push({ name, description: def.description ?? "" });
		}
		if (features.length) out.push({ className: c.definition?.name ?? "Unknown", level, features });
	}
	return out;
}

function itemWeight(def: DdbItemDefinition, qty: number): number | null {
	if (def.weight == null) return null;
	const bundle = def.bundleSize && def.bundleSize > 0 ? def.bundleSize : 1;
	return (def.weight * qty) / bundle;
}

// With includeCustomItems=true D&D Beyond already lists custom items inside
// `inventory` as well as in `customItems`. Only keep the ones not already there,
// otherwise a Crystal Orb or a Diamond would show up twice.
function uniqueCustomItems(char: DdbCharacter): DdbCustomItem[] {
	const owned = new Set((char.inventory ?? []).map((i) => (i.definition?.name ?? "").toLowerCase()));
	return (char.customItems ?? []).filter((c) => !owned.has((c.name ?? "").toLowerCase()));
}

const DAMAGE_TYPES: Record<number, string> = {
	1: "Bludgeoning", 2: "Piercing", 3: "Slashing", 4: "Necrotic", 5: "Acid", 6: "Cold",
	7: "Fire", 8: "Lightning", 9: "Poison", 10: "Psychic", 11: "Radiant", 12: "Thunder", 13: "Force",
};

const CONDITION_NAMES: Record<number, string> = {
	1: "Blinded", 2: "Charmed", 3: "Deafened", 4: "Exhaustion", 5: "Frightened",
	6: "Grappled", 7: "Incapacitated", 8: "Invisible", 9: "Paralyzed", 10: "Petrified",
	11: "Poisoned", 12: "Prone", 13: "Restrained", 14: "Stunned", 15: "Unconscious",
};

// ─── Spell damage helpers ───────────────────────────────────────────────────────────

function parseDice(s: string): { count: number; sides: number } | null {
	const m = s.match(/^(\d+)d(\d+)$/);
	return m ? { count: parseInt(m[1], 10), sides: parseInt(m[2], 10) } : null;
}

// base + extra * times, merged into one dice string when the die size matches.
function addDice(base: string, extra: string, times: number): string {
	if (times <= 0) return base;
	const b = parseDice(base);
	const e = parseDice(extra);
	if (b && e && b.sides === e.sides) return `${b.count + e.count * times}d${b.sides}`;
	return base + Array.from({ length: times }, () => `+${extra}`).join("");
}

function damageModifier(def: DdbDefinition): DdbSpellModifier | undefined {
	return (def.modifiers ?? []).find((m) => m.type === "damage" && m.die?.diceString);
}

// Upcast / level-scaling entries that carry dice.
function diceEntries(def: DdbDefinition, mod: DdbSpellModifier | undefined): DdbHigherLevel[] {
	const fromMod = (mod?.atHigherLevels?.higherLevelDefinitions ?? []).filter((h) => !!h.dice?.diceString);
	if (fromMod.length) return fromMod;
	return (def.atHigherLevels?.higherLevelDefinitions ?? []).filter((h) => !!h.dice?.diceString);
}

// A leveled spell whose damage grows with the slot used (Earth Tremor, Spray of Cards).
// D&D Beyond lists these once for every slot level they can be cast at.
function canUpcastDamage(def: DdbDefinition): boolean {
	if ((def.level ?? 0) === 0) return false;
	const mod = damageModifier(def);
	return !!mod && diceEntries(def, mod).length > 0;
}

// Damage dice of a spell. Cantrips scale with character level only when the spell's
// data says its damage dice grow (Finger Guns only grows its range, so it stays 2d6).
// Leveled spells grow with the slot level they are cast at.
function spellDamageAt(def: DdbDefinition, charLevel: number, castLevel?: number): { dice: string | null; type: string } {
	const mod = damageModifier(def);
	const base = mod?.die?.diceString;
	if (!mod || !base) return { dice: null, type: "" };
	let dice = base;
	const spellLevel = def.level ?? 0;
	const entries = diceEntries(def, mod);
	if (spellLevel === 0) {
		if (def.scaleType === "characterlevel") {
			if (entries.length) {
				const reached = entries
					.filter((h) => (h.level ?? 0) <= charLevel)
					.sort((a, b) => (a.level ?? 0) - (b.level ?? 0));
				const top = reached[reached.length - 1];
				const topDice = top?.dice?.diceString;
				if (top && topDice) {
					const baseP = parseDice(base);
					const topP = parseDice(topDice);
					// A bigger dice count is the full damage at that level; otherwise it is an add-on.
					dice = baseP && topP && topP.count > baseP.count ? topDice : addDice(base, topDice, reached.length);
				}
			} else if ((def.atHigherLevels?.higherLevelDefinitions ?? []).length === 0 && (def.atHigherLevels?.additionalAttacks?.length ?? 0) === 0) {
				const mult = 1 + (charLevel >= 5 ? 1 : 0) + (charLevel >= 11 ? 1 : 0) + (charLevel >= 17 ? 1 : 0);
				const p = parseDice(base);
				if (p) dice = `${p.count * mult}d${p.sides}`;
			}
		}
	} else if (castLevel != null && castLevel > spellLevel && entries.length) {
		const h = entries[0];
		const extra = h.dice?.diceString;
		const step = h.level && h.level > 0 ? h.level : 1;
		if (extra) dice = addDice(base, extra, Math.floor((castLevel - spellLevel) / step));
	}
	return { dice, type: mod.subType ?? "" };
}

function capitalize(s: string): string {
	return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

// "Effect" column: damage, conditions, or the spell's tags (Buff, Debuff, ...).
function spellEffect(def: DdbDefinition, dmg: { dice: string | null; type: string }): string {
	const parts: string[] = [];
	if (dmg.dice) parts.push(`${dmg.dice}${dmg.type ? ` ${capitalize(dmg.type)}` : ""}`);
	const conditions = (def.conditions ?? [])
		.map((c) => (c.conditionId != null ? CONDITION_NAMES[c.conditionId] : undefined))
		.filter((c): c is string => !!c);
	if (conditions.length) parts.push(conditions.join(", "));
	if (!parts.length) {
		const tags = (def.tags ?? []).filter((t) => t !== "Damage");
		if (tags.length) parts.push(tags.join(", "));
	}
	return parts.length ? parts.join("; ") : "—";
}

// ─── Markdown builder ─────────────────────────────────────────────────────────

// Modifiers (feats, race, class, background) can grant flat bonuses to ability scores.
// bonusStats from the API is typically all-null; the real bonuses live in modifiers[*].
// Shared by buildMarkdown() and Plugin.importCharacter() (which needs the raw scores
// again to populate charCache for the Interactive Character Sheet).
function computeRawStats(char: DdbCharacter): Record<string, number> {
	const statSubTypeToId: Record<string, number> = {
		"strength-score": 1, "dexterity-score": 2, "constitution-score": 3,
		"intelligence-score": 4, "wisdom-score": 5, "charisma-score": 6,
	};
	const allModifiers = getAllModifiers(char);
	const modifierStatBonuses: DdbStat[] = allModifiers
		.filter((m) => m.type === "bonus" && m.subType in statSubTypeToId && m.value != null)
		.map((m) => ({ id: statSubTypeToId[m.subType], value: m.value ?? 0 }));
	const effectiveBonusStats = [
		...(char.bonusStats ?? []).filter((s) => s.value != null),
		...modifierStatBonuses,
	];
	return {
		str: getStatValue(char.stats ?? [], char.overrideStats ?? [], effectiveBonusStats, 1),
		dex: getStatValue(char.stats ?? [], char.overrideStats ?? [], effectiveBonusStats, 2),
		con: getStatValue(char.stats ?? [], char.overrideStats ?? [], effectiveBonusStats, 3),
		int: getStatValue(char.stats ?? [], char.overrideStats ?? [], effectiveBonusStats, 4),
		wis: getStatValue(char.stats ?? [], char.overrideStats ?? [], effectiveBonusStats, 5),
		cha: getStatValue(char.stats ?? [], char.overrideStats ?? [], effectiveBonusStats, 6),
	};
}

// AC + initiative derived from the full API character. Used by buildMarkdown() and
// Plugin.importCharacter() so the note and the cached sheet data always agree.
function computeDerived(char: DdbCharacter, rawStats: Record<string, number>): { ac: number; initiative: number } {
	const allMods = getAllModifiers(char);
	const pb = profBonus(calcLevel(char.classes ?? []));
	const byId: Record<number, number> = {
		1: rawStats.str, 2: rawStats.dex, 3: rawStats.con,
		4: rawStats.int, 5: rawStats.wis, 6: rawStats.cha,
	};
	return {
		ac: calcAC(char, rawStats.dex, byId, allMods),
		initiative: calcInitiative(char, rawStats.dex, pb, allMods),
	};
}

function buildMarkdown(
	data: DdbApiResponse,
	settings: DnDBeyondImporterSettings
): string {
	const char = data.data;
	if (!char) throw new Error("Unexpected API response structure");

	const classes: DdbClass[] = char.classes ?? [];
	const totalLevel = calcLevel(classes);
	const pb = profBonus(totalLevel);

	const rawStats = computeRawStats(char);
	const allModifiers = getAllModifiers(char);

	const hp = calcHP(char, rawStats.con, totalLevel, allModifiers);
	const { ac, initiative } = computeDerived(char, rawStats);
	const spellcasting = computeSpellcasting(char, rawStats, pb);
	const slots = getSpellSlots(char);
	const skills = computeSkills(char, rawStats, pb);
	const passiveOf = (key: string): number => skills.find((s) => s.key === key)?.passive ?? 10;

	const raceName: string = char.race?.fullName ?? char.race?.baseName ?? "Unknown Race";
	const classString = classes
		.map((c) => `${c.definition?.name ?? "Unknown"} ${c.level ?? 0}`)
		.join(" / ");
	const background: string = char.background?.definition?.name ?? "Unknown Background";
	const alignment: string =
		char.alignmentId != null ? alignmentName(char.alignmentId) : "Unaligned";

	const tags = ["dnd-character", raceName.toLowerCase().replace(/\s+/g, "-")];
	classes.forEach((c) => {
		const cname = c.definition?.name;
		if (cname) tags.push(cname.toLowerCase());
	});

	const slotMaxArr: number[] = [];
	const slotUsedArr: number[] = [];
	for (let lvl = 1; lvl <= 9; lvl++) {
		const s = slots.find((x) => x.level === lvl);
		slotMaxArr.push(s?.max ?? 0);
		slotUsedArr.push(s?.used ?? 0);
	}

	// ── YAML Front Matter ───────────────────────────────────────────────────
	let md = `---
name: "${char.name ?? ""}"
race: "${raceName}"
class: "${classString}"
level: ${totalLevel}
background: "${background}"
alignment: "${alignment}"
xp: ${char.currentXp ?? 0}
hp: ${hp.max}
modifier: ${Math.floor((rawStats.dex - 10) / 2)}
initiative: ${initiative}
hp_current: ${hp.current}
hp_temp: ${hp.temp}
ac: ${ac}
speed: ${char.race?.weightSpeeds?.normal?.walk ?? 30}
proficiency_bonus: ${pb}
passive_perception: ${passiveOf("perception")}
passive_investigation: ${passiveOf("investigation")}
passive_insight: ${passiveOf("insight")}
`;
	if (spellcasting) {
		md += `spell_ability: "${spellcasting.abilityKey.toUpperCase()}"
spell_save_dc: ${spellcasting.dc}
spell_attack: ${spellcasting.attack}
spell_slots_max: [${slotMaxArr.join(", ")}]
spell_slots_used: [${slotUsedArr.join(", ")}]
`;
	}
	md += `str: ${rawStats.str}
dex: ${rawStats.dex}
con: ${rawStats.con}
int: ${rawStats.int}
wis: ${rawStats.wis}
cha: ${rawStats.cha}
tags: [${tags.map((t) => `"${t}"`).join(", ")}]
dndbeyond_id: ${char.id}
---

`;

	// ── Title ───────────────────────────────────────────────────────────────
	md += `# ${char.name ?? "Unknown Character"}\n\n`;
	if (char.avatarUrl) md += `![${char.name ?? ""}](${char.avatarUrl})\n\n`;
	md += `> **${classString}** • ${raceName} • Level ${totalLevel}\n`;
	md += `> *${background} — ${alignment}*\n\n`;

	// ── Interactive Sheet Button marker (post-processor picks this up) ────────
	md += `\`\`\`dnd-sheet-launcher\ncharId:${char.id}\n\`\`\`\n\n`;

	// ── HP Tracker Widget ────────────────────────────────────────────────────────
	md += buildHPTrackerWidget(char.id, hp.max, hp.current, hp.temp);

	// ── Core Stats ──────────────────────────────────────────────────────────
	md += `## Core Stats\n\n`;
	md += `| HP | AC | Speed | Initiative | Proficiency Bonus |\n`;
	md += `|:---:|:---:|:---:|:---:|:---:|\n`;
	md += `| ${hp.current} / ${hp.max}${hp.temp > 0 ? ` (+${hp.temp} temp)` : ""} | ${ac} | ${char.race?.weightSpeeds?.normal?.walk ?? 30} ft | ${signed(initiative)} | +${pb} |\n\n`;

	// ── Ability Scores ──────────────────────────────────────────────────────
	md += `## Ability Scores\n\n`;
	md += `| STR | DEX | CON | INT | WIS | CHA |\n`;
	md += `|:---:|:---:|:---:|:---:|:---:|:---:|\n`;
	md += `| ${rawStats.str} (${modStr(rawStats.str)}) | ${rawStats.dex} (${modStr(rawStats.dex)}) | ${rawStats.con} (${modStr(rawStats.con)}) | ${rawStats.int} (${modStr(rawStats.int)}) | ${rawStats.wis} (${modStr(rawStats.wis)}) | ${rawStats.cha} (${modStr(rawStats.cha)}) |\n\n`;

	// ── Saving Throws ───────────────────────────────────────────────────────
	md += buildSavingThrows(char, rawStats, pb);

	// ── Skills ──────────────────────────────────────────────────────────────
	md += buildSkillsSection(skills);

	// ── Passive Scores ──────────────────────────────────────────────────────
	md += `## Passive Scores\n\n`;
	md += `| Perception | Investigation | Insight |\n`;
	md += `|:---:|:---:|:---:|\n`;
	md += `| ${passiveOf("perception")} | ${passiveOf("investigation")} | ${passiveOf("insight")} |\n\n`;

	// ── Proficiencies & Languages ───────────────────────────────────────────
	md += buildProficiencies(char);

	// ── Currency ────────────────────────────────────────────────────────────
	const curr = char.currencies;
	if (curr) {
		md += `## Currency\n\n`;
		md += `| CP | SP | EP | GP | PP |\n`;
		md += `|:---:|:---:|:---:|:---:|:---:|\n`;
		md += `| ${curr.cp ?? 0} | ${curr.sp ?? 0} | ${curr.ep ?? 0} | ${curr.gp ?? 0} | ${curr.pp ?? 0} |\n\n`;
	}

	// ── Equipment ───────────────────────────────────────────────────────────
	const customItems = uniqueCustomItems(char);
	if (settings.includeEquipment && ((char.inventory?.length ?? 0) > 0 || customItems.length > 0)) {
		md += buildEquipment(char.inventory ?? [], customItems);
	}

	// ── Actions & Attacks ───────────────────────────────────────────────────
	const actionList = extractActions(char, rawStats, pb);
	if (actionList.length) {
		md += buildActionsSection(actionList);
	}

	// ── Features & Traits ───────────────────────────────────────────────────
	if (settings.includeFeatures) {
		md += buildFeatures(char);
	}

	// ── Spells ──────────────────────────────────────────────────────────────
	if (settings.includeSpells) {
		const spellSection = buildSpells(char, spellcasting, slots, totalLevel);
		if (spellSection) md += spellSection;
	}

	// ── Backstory & Notes ───────────────────────────────────────────────────
	if (settings.includeBackstory) {
		md += buildBackstory(char);
	}

	// ── Player Notes ────────────────────────────────────────────────────────
	md += `## Session Notes\n\n*Add your notes here.*\n\n`;
	md += `---\n*Imported from [D&D Beyond](https://www.dndbeyond.com/characters/${char.id}) — Level ${totalLevel} ${char.name ?? ""}*\n`;

	return md;
}

// ─── HP Tracker Widget ────────────────────────────────────────────────────────
// Outputs a marker <div> only — the MarkdownPostProcessor in onload() wires it up.

function buildHPTrackerWidget(charId: number, maxHp: number, currentHp: number, tempHp: number): string {
	return `\`\`\`dnd-hp-tracker\ncharId:${charId}\nmaxHp:${maxHp}\ncurrentHp:${currentHp}\ntempHp:${tempHp}\n\`\`\`\n\n`;
}

// ─── Section builders ─────────────────────────────────────────────────────────

function buildSavingThrows(
	char: DdbCharacter,
	stats: Record<string, number>,
	pb: number
): string {
	const statKeys = [
		{ key: "str", label: "STR", subType: "strength-saving-throws" },
		{ key: "dex", label: "DEX", subType: "dexterity-saving-throws" },
		{ key: "con", label: "CON", subType: "constitution-saving-throws" },
		{ key: "int", label: "INT", subType: "intelligence-saving-throws" },
		{ key: "wis", label: "WIS", subType: "wisdom-saving-throws" },
		{ key: "cha", label: "CHA", subType: "charisma-saving-throws" },
	];

	const allMods = getAllModifiers(char);
	const cells = statKeys.map(({ key, subType }) => {
		const statVal = stats[key] ?? 10;
		const base = Math.floor((statVal - 10) / 2);
		const isProficient = allMods.some(
			(m) => m.type === "proficiency" && m.subType === subType
		);
		const total = isProficient ? base + pb : base;
		const str = total >= 0 ? `+${total}` : `${total}`;
		const advState = getAdvantageState(allMods, subType, "saving-throws");
		const advMarker = formatAdvMarkerMd(advState);
		return (isProficient ? `**${str}** ✓` : str) + advMarker;
	});

	let md = `## Saving Throws\n\n`;
	md += `| STR | DEX | CON | INT | WIS | CHA |\n`;
	md += `|:---:|:---:|:---:|:---:|:---:|:---:|\n`;
	md += `| ${cells.join(" | ")} |\n\n`;
	return md;
}

function buildSkillsSection(skills: SkillResult[]): string {
	let md = `## Skills\n\n`;
	md += `| Skill | Stat | Bonus |\n`;
	md += `|:---|:---:|:---:|\n`;

	for (const skill of skills) {
		const bonusStr = signed(skill.bonus);
		const marker = skill.expertise ? " ★" : skill.prof ? " ✓" : "";
		const advMarker = formatAdvMarkerMd(skill.adv);
		md += `| ${skill.name}${marker} | ${skill.stat.toUpperCase()} | ${bonusStr}${advMarker} |\n`;
	}

	md += "\n*✓ = Proficient, ★ = Expertise, ▲A = Advantage, –N = None, ▼D = Disadvantage. Non-proficient skills include Jack of All Trades when the character has it.*\n\n";
	return md;
}

function buildProficiencies(char: DdbCharacter): string {
	const { languages, armor, weapons, tools } = collectProficiencies(char);

	let md = `## Proficiencies & Languages\n\n`;
	if (languages.length) md += `**Languages:** ${languages.join(", ")}\n\n`;
	if (armor.length) md += `**Armor:** ${armor.join(", ")}\n\n`;
	if (weapons.length) md += `**Weapons:** ${weapons.join(", ")}\n\n`;
	if (tools.length) md += `**Tools:** ${tools.join(", ")}\n\n`;

	return md;
}

function buildEquipment(inventory: DdbInventoryItem[], customItems: DdbCustomItem[]): string {
	let md = `## Equipment\n\n`;
	md += `| Item | Qty | Equipped | Weight |\n`;
	md += `|:---|:---:|:---:|:---:|\n`;

	for (const item of inventory) {
		const def = item.definition;
		if (!def) continue;
		const name = def.name ?? "Unknown Item";
		const qty = item.quantity ?? 1;
		const equipped = item.equipped ? "✓" : "—";
		const w = itemWeight(def, qty);
		const weight = w != null ? `${w.toFixed(1)} lbs` : "—";
		md += `| ${name} | ${qty} | ${equipped} | ${weight} |\n`;
	}

	for (const item of customItems) {
		const qty = item.quantity ?? 1;
		const weight = item.weight != null ? `${(item.weight * qty).toFixed(1)} lbs` : "—";
		md += `| ${item.name ?? "Custom Item"} | ${qty} | — | ${weight} |\n`;
	}

	md += "\n";
	return md;
}

function buildActionsSection(actions: CharacterAction[]): string {
	let md = `## Actions & Attacks\n\n`;
	md += `| Name | ATK Bonus | Damage | Range | Notes |\n`;
	md += `|:---|:---:|:---|:---:|:---|\n`;
	for (const a of actions) {
		const atkStr = a.attackBonus != null
			? (a.attackBonus >= 0 ? `+${a.attackBonus}` : `${a.attackBonus}`)
			: "—";
		const dmgStr = a.damageDice
			? `${a.damageDice}${a.damageBonus !== 0 ? (a.damageBonus >= 0 ? `+${a.damageBonus}` : `${a.damageBonus}`) : ""}`
			: (a.damageBonus !== 0 ? `${a.damageBonus}` : "—");
		const prefix = a.isSpell ? "✨ " : "⚔️ ";
		md += `| ${prefix}${a.name} | ${atkStr} | ${dmgStr} | ${a.range} | ${a.notes || "—"} |\n`;
	}
	md += "\n";
	return md;
}

function buildFeatures(char: DdbCharacter): string {
	let md = `## Features & Traits\n\n`;

	// 1) Class features, grouped by class
	const classFeatureGroups = getClassFeatureList(char);
	if (classFeatureGroups.length) {
		md += `### Class Features\n\n`;
		for (const group of classFeatureGroups) {
			md += `#### ${group.className} (Level ${group.level})\n\n`;
			for (const feature of group.features) {
				md += `**${feature.name}**\n`;
				if (feature.description) md += `${stripHtml(feature.description)}\n`;
				md += "\n";
			}
		}
	}

	// 2) Features (feats)
	const feats: DdbFeat[] = char.feats ?? [];
	if (feats.length) {
		md += `### Features\n\n`;
		for (const feat of feats) {
			const def = feat.definition;
			if (!def) continue;
			md += `**${def.name ?? ""}**\n`;
			if (def.description) md += `${stripHtml(def.description)}\n`;
			md += "\n";
		}
	}

	// 3) Traits (racial traits)
	const raceTraits: DdbRacialTrait[] = char.race?.racialTraits ?? [];
	if (raceTraits.length) {
		md += `### Traits\n\n`;
		for (const trait of raceTraits) {
			const def = trait.definition;
			if (!def) continue;
			md += `**${def.name ?? ""}**\n`;
			if (def.description) md += `${stripHtml(def.description)}\n`;
			md += "\n";
		}
	}

	const t = char.traits;
	if (t) {
		md += `### Character Traits\n\n`;
		if (t.personalityTraits) md += `**Personality:** ${t.personalityTraits}\n\n`;
		if (t.ideals) md += `**Ideals:** ${t.ideals}\n\n`;
		if (t.bonds) md += `**Bonds:** ${t.bonds}\n\n`;
		if (t.flaws) md += `**Flaws:** ${t.flaws}\n\n`;
		if (t.appearance) md += `**Appearance:** ${t.appearance}\n\n`;
	}

	return md;
}

interface SpellRow {
	def: DdbDefinition;
	prepared: boolean;
	castLevel: number;
	upcastFrom?: number;
}

function buildSpells(
	char: DdbCharacter,
	spellcasting: Spellcasting | null,
	slots: Array<{ level: number; max: number; used: number }>,
	charLevel: number,
): string {
	const allSpells: DdbSpell[] = [];

	if (Array.isArray(char.classSpells)) {
		for (const cs of char.classSpells) {
			for (const spell of cs.spells ?? []) allSpells.push(spell);
		}
	}

	for (const src of ["race", "background", "feat", "class", "item"]) {
		for (const spell of char.spells?.[src] ?? []) allSpells.push(spell);
	}

	if (!allSpells.length && !slots.length) return "";

	let md = `## Spells\n\n`;

	if (spellcasting) {
		md += `**Spellcasting ability:** ${spellcasting.abilityKey.toUpperCase()} (${signed(spellcasting.mod)}) • **Spell save DC:** ${spellcasting.dc} • **Spell attack:** ${signed(spellcasting.attack)}\n\n`;
	}

	const byLevel: Map<number, SpellRow[]> = new Map();
	const addRow = (lvl: number, row: SpellRow): void => {
		if (!byLevel.has(lvl)) byLevel.set(lvl, []);
		byLevel.get(lvl)?.push(row);
	};
	for (const spell of allSpells) {
		if (!spell.definition) continue;
		const lvl = spell.definition.level ?? 0;
		addRow(lvl, { def: spell.definition, prepared: !!spell.prepared, castLevel: lvl });
	}

	// D&D Beyond lists a spell whose damage grows with the slot (Earth Tremor,
	// Spray of Cards) once for each higher slot level it can be cast with.
	const maxSlotLevel = slots.reduce((m, s) => (s.max > 0 ? Math.max(m, s.level) : m), 0);
	for (const spell of allSpells) {
		const def = spell.definition;
		if (!def || !canUpcastDamage(def)) continue;
		const base = def.level ?? 0;
		for (let lvl = base + 1; lvl <= maxSlotLevel; lvl++) {
			addRow(lvl, { def, prepared: !!spell.prepared, castLevel: lvl, upcastFrom: base });
		}
	}

	const levelNames = [
		"Cantrips", "1st Level", "2nd Level", "3rd Level",
		"4th Level", "5th Level", "6th Level", "7th Level",
		"8th Level", "9th Level",
	];

	for (const [lvl, rows] of [...byLevel.entries()].sort((a, b) => a[0] - b[0])) {
		md += `### ${levelNames[lvl] ?? `Level ${lvl}`}\n\n`;
		md += `| Spell | School | Cast Time | Range | Hit / DC | Effect | Conc. | Prepared |\n`;
		md += `|:---|:---|:---|:---|:---:|:---|:---:|:---:|\n`;
		for (const row of rows) {
			const def = row.def;
			const school = def.school ?? "—";
			const castTime =
				def.activation?.activationTime != null
					? `${def.activation.activationTime} ${activationTypeName(def.activation.activationType ?? 1)}`
					: "—";
			const range =
				def.range?.rangeValue != null
					? `${def.range.rangeValue} ft`
					: def.range?.origin ?? "—";
			const conc = def.concentration ? "✓" : "—";
			const prepared = row.prepared ? "✓" : "—";

			let hitDc = "—";
			if (spellcasting) {
				if (def.requiresAttackRoll) {
					hitDc = signed(spellcasting.attack);
				} else if (def.requiresSavingThrow) {
					const saveKey = def.saveDcAbilityId != null ? ABILITY_KEYS[def.saveDcAbilityId - 1] : undefined;
					hitDc = `${saveKey ? `${saveKey.toUpperCase()} ` : ""}${spellcasting.dc}`;
				}
			}

			const effect = spellEffect(def, spellDamageAt(def, charLevel, row.castLevel));
			const nameCell = `**${def.name ?? ""}**${row.upcastFrom != null ? ` *(${ordinal(row.upcastFrom)}-level spell)*` : ""}`;
			md += `| ${nameCell} | ${school} | ${castTime} | ${range} | ${hitDc} | ${effect} | ${conc} | ${prepared} |\n`;
		}
		md += "\n";
	}

	// Spell slots (maximum from the class table, minus slots already used)
	if (slots.length) {
		md += `### Spell Slots\n\n`;
		md += `| Level | Max | Used | Remaining |\n`;
		md += `|:---:|:---:|:---:|:---:|\n`;
		for (const slot of slots) {
			md += `| ${slot.level} | ${slot.max} | ${slot.used} | ${Math.max(0, slot.max - slot.used)} |\n`;
		}
		md += "\n";
	}

	return md;
}

function buildBackstory(char: DdbCharacter): string {
	const notes = char.notes;
	if (!notes) return "";

	let md = `## Backstory & Notes\n\n`;
	if (notes.backstory) md += `### Backstory\n\n${stripHtml(notes.backstory)}\n\n`;
	if (notes.personalityTraits)
		md += `**Personality Traits:** ${notes.personalityTraits}\n\n`;
	if (notes.allies) md += `**Allies & Organizations:** ${notes.allies}\n\n`;
	if (notes.enemies) md += `**Enemies:** ${notes.enemies}\n\n`;
	if (notes.otherNotes) md += `**Other Notes:** ${notes.otherNotes}\n\n`;

	return md;
}

// ─── Actions extractor ───────────────────────────────────────────────────────

// onlyEquipped = true: the note lists equipped weapons only (as D&D Beyond does).
// onlyEquipped = false: every weapon is returned with an itemKey, so the Interactive
// Sheet can show or hide it when the equipped toggle changes, with no new fetch.
function extractActions(
	char: DdbCharacter,
	stats: Record<string, number>,
	pb: number,
	onlyEquipped = true,
): CharacterAction[] {
	const actions: CharacterAction[] = [];
	const allMods = getAllModifiers(char);
	const strMod = abilityMod(stats.str);
	const dexMod = abilityMod(stats.dex);
	const charLevel = calcLevel(char.classes ?? []);
	const modBonus = (subType: string): number =>
		allMods
			.filter((m) => m.type === "bonus" && m.subType === subType)
			.reduce((sum, m) => sum + (m.value ?? m.fixedValue ?? 0), 0);

	for (const item of char.inventory ?? []) {
		const def = item.definition;
		if (!def) continue;
		if (onlyEquipped && !item.equipped) continue;

		// Any weapon: filterType Weapon, an attack type, or custom/magic weapons with weaponBehaviors.
		const hasWeaponBehaviors = Array.isArray(def.weaponBehaviors) && def.weaponBehaviors.length > 0;
		if (def.filterType !== "Weapon" && def.attackType == null && !hasWeaponBehaviors) continue;

		const propNames = (def.properties ?? []).map((p) => p.name ?? "").filter(Boolean);
		const isFinesse = propNames.includes("Finesse");
		const isThrown = propNames.includes("Thrown");
		const isRanged = def.attackType === 2;
		const atkMod = isRanged ? dexMod : (isFinesse ? Math.max(strMod, dexMod) : strMod);

		// Magic weapons (+1, +2, ...) add to both attack and damage.
		const magic = (def.grantedModifiers ?? [])
			.filter((m) => m.type === "bonus" && m.subType === "magic")
			.reduce((sum, m) => sum + (m.value ?? m.fixedValue ?? 0), 0);
		const styleBonus = modBonus(isRanged ? "ranged-weapon-attacks" : "melee-weapon-attacks");

		const proficient = isWeaponProficient(def, allMods);
		const attackBonus = atkMod + (proficient ? pb : 0) + magic + styleBonus;

		// Only use damage dice if explicitly defined on the item — homebrew items with no
		// damage field (e.g. utility weapons) are ATK-only and show no DMG roll.
		const dmgDice: string | null = def.damage?.diceString ?? null;
		const fixedVal: number | null = def.damage?.fixedValue ?? null;
		const dmgBonus = dmgDice != null || fixedVal != null ? atkMod + (fixedVal ?? 0) + magic : 0;

		let rangeStr: string;
		if (def.range) {
			rangeStr = def.longRange ? `${def.range}/${def.longRange} ft` : `${def.range} ft`;
			if (!isRanged && isThrown) rangeStr = `5 ft (thrown ${rangeStr})`;
		} else {
			rangeStr = isRanged ? "Ranged" : (propNames.includes("Reach") ? "10 ft" : "5 ft");
		}

		const notes = [...(def.damageType ? [def.damageType] : []), ...propNames.filter((p) => p !== "Range")];
		if (!proficient) notes.push("Not proficient");

		actions.push({
			name: def.name ?? "Unknown Weapon",
			attackBonus,
			damageDice: dmgDice,
			damageBonus: dmgBonus,
			range: rangeStr,
			notes: notes.join(", "),
			isSpell: false,
			itemKey: itemKeyOf(def.name),
		});
	}

	// Attack actions granted by race / class / feats (e.g. Tortle Claws)
	const seenActions = new Set<string>();
	const actionGroups: Array<DdbAction[] | null | undefined> = [
		char.actions?.race, char.actions?.class, char.actions?.feat, char.actions?.background, char.actions?.item,
	];
	for (const group of actionGroups) {
		for (const a of group ?? []) {
			if (!a.name || seenActions.has(a.name)) continue;
			if (a.abilityModifierStatId == null || a.attackSubtype == null || !a.dice?.diceString) continue;
			const key = ABILITY_KEYS[a.abilityModifierStatId - 1];
			if (!key) continue;
			seenActions.add(a.name);
			const aMod = abilityMod(stats[key]);
			actions.push({
				name: a.name,
				attackBonus: aMod + (a.isProficient ? pb : 0),
				damageDice: a.dice.diceString,
				damageBonus: aMod,
				range: a.attackTypeRange === 2 ? "Ranged" : "5 ft",
				notes: a.damageTypeId != null ? (DAMAGE_TYPES[a.damageTypeId] ?? "") : "",
				isSpell: false,
			});
		}
	}

	// Unarmed strike always present
	const unarmedDmg = 1 + strMod;
	actions.push({
		name: "Unarmed Strike",
		attackBonus: strMod + pb,
		damageDice: null,
		damageBonus: unarmedDmg,
		range: "5 ft",
		notes: "Bludgeoning",
		isSpell: false,
	});

	// Attack / damage / save cantrips, using the spellcasting ability (CHA for bards, etc.)
	const spellcasting = computeSpellcasting(char, stats, pb);
	const allSpells: DdbSpell[] = [];
	if (Array.isArray(char.classSpells)) {
		for (const cs of char.classSpells) for (const sp of cs.spells ?? []) allSpells.push(sp);
	}
	for (const src of ["race", "background", "feat", "class", "item"]) {
		for (const sp of char.spells?.[src] ?? []) allSpells.push(sp);
	}
	const seenCantrips = new Set<string>();
	for (const spell of allSpells) {
		const def = spell.definition;
		if (!def || (def.level ?? 0) !== 0 || !def.name || seenCantrips.has(def.name)) continue;
		const dmg = spellDamageAt(def, charLevel);
		const attacks = def.requiresAttackRoll === true;
		const saves = def.requiresSavingThrow === true;
		if (!attacks && !saves && !dmg.dice) continue;
		seenCantrips.add(def.name);
		const rangeVal = def.range?.rangeValue;
		const noteParts: string[] = [];
		if (saves && spellcasting) {
			const saveKey = def.saveDcAbilityId != null ? ABILITY_KEYS[def.saveDcAbilityId - 1] : undefined;
			noteParts.push(`DC ${spellcasting.dc}${saveKey ? ` ${saveKey.toUpperCase()}` : ""} save`);
		}
		if (dmg.type) noteParts.push(capitalize(dmg.type));
		if (def.school) noteParts.push(def.school);
		actions.push({
			name: def.name,
			attackBonus: attacks && spellcasting ? spellcasting.attack : null,
			damageDice: dmg.dice,
			damageBonus: 0,
			range: rangeVal ? `${rangeVal} ft` : (def.range?.origin ?? "—"),
			notes: noteParts.join(", "),
			isSpell: true,
		});
	}

	return actions;
}

// ─── Import Modal ─────────────────────────────────────────────────────────────

class ImportModal extends Modal {
	plugin: InstanceType<typeof Plugin> & {
		importCharacter: (url: string) => Promise<void>;
		hpTracking: Map<string, { maxHp: number; currentHp: number; tempHp: number }>;
	};
	private urlValue = "";

	constructor(app: App, plugin: ImportModal["plugin"]) {
		super(app);
		this.plugin = plugin;
	}

	onOpen() {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.createEl("h2", { text: "Import D&D Beyond Character" });
		contentEl.createEl("p", {
			text: "Paste the character URL or numeric ID. The character must be set to Public on D&D Beyond.",
			cls: "setting-item-description",
		});

		const input = contentEl.createEl("input", {
			type: "text",
			placeholder: "https://www.dndbeyond.com/characters/137202151/…",
			cls: "dndbi-import-input",
		});

		input.addEventListener("input", (e) => {
			this.urlValue = (e.target as HTMLInputElement).value;
		});
		input.addEventListener("keydown", (e) => {
			if (e.key === "Enter") {
				this.submit().catch((err: unknown) => {
					console.error("Import failed:", err);
				});
			}
		});

		const btnRow = contentEl.createDiv({ cls: "dndbi-import-btn-row" });

		const cancelBtn = btnRow.createEl("button", { text: "Cancel" });
		cancelBtn.addEventListener("click", () => this.close());

		const importBtn = btnRow.createEl("button", {
			text: "Import",
			cls: "mod-cta",
		});
		importBtn.addEventListener("click", () => {
			this.submit().catch((err: unknown) => {
				console.error("Import failed:", err);
			});
		});

		window.setTimeout(() => input.focus(), 50);
	}

	private async submit() {
		this.close();
		await this.plugin.importCharacter(this.urlValue.trim());
	}

	onClose() {
		this.contentEl.empty();
	}
}


class HPTrackerModal extends Modal {
	plugin: InstanceType<typeof Plugin> & {
		hpTracking: Map<string, { maxHp: number; currentHp: number; tempHp: number }>;
	};
	characterId: string;

	constructor(app: App, plugin: HPTrackerModal["plugin"], characterId: string) {
		super(app);
		this.plugin = plugin;
		this.characterId = characterId;
	}

	onOpen() {
		const { contentEl } = this;
		contentEl.empty();

		contentEl.createEl("h2", { text: "❤️ HP Tracker" });

		let trackerEntry = this.plugin.hpTracking.get(this.characterId);
		if (!trackerEntry) {
			trackerEntry = { maxHp: 30, currentHp: 30, tempHp: 0 };
			this.plugin.hpTracking.set(this.characterId, trackerEntry);
		}
		const tracker: { maxHp: number; currentHp: number; tempHp: number } = trackerEntry;

		// ── HP Display ───────────────────────────────────────────────────────
		const displayEl = contentEl.createDiv({ cls: "dndbi-hpmodal-display" });

		const hpBarEl = displayEl.createDiv({ cls: "dndbi-hpmodal-bar-wrap" });

		const hpFillEl = hpBarEl.createDiv({ cls: "dndbi-hpmodal-bar-fill" });

		const hpTextEl = displayEl.createDiv({ cls: "dndbi-hpmodal-text" });

		const tempEl = displayEl.createDiv({ cls: "dndbi-hpmodal-temp" });

		const updateDisplay = () => {
			const total = tracker.currentHp + tracker.tempHp;
			hpTextEl.setText(`${total}/${tracker.maxHp} HP`);
			tempEl.setText(tracker.tempHp > 0 ? `Temp: ${tracker.tempHp}` : "");

			const newPercent = Math.max(0, (tracker.currentHp / tracker.maxHp) * 100);
			hpFillEl.setCssStyles({ width: `${newPercent}%` });
			hpFillEl.removeClass("dndbi-hpmodal-bar-fill--high", "dndbi-hpmodal-bar-fill--mid", "dndbi-hpmodal-bar-fill--low");
			if (newPercent > 50) {
				hpFillEl.addClass("dndbi-hpmodal-bar-fill--high");
			} else if (newPercent > 25) {
				hpFillEl.addClass("dndbi-hpmodal-bar-fill--mid");
			} else {
				hpFillEl.addClass("dndbi-hpmodal-bar-fill--low");
			}
		};

		// ── Current HP Controls ──────────────────────────────────────────────
		contentEl.createEl("h3", { text: "Current HP" });

		const currentCtrlEl = contentEl.createDiv({ cls: "dndbi-hpmodal-ctrl-row" });

		const currentInputEl = currentCtrlEl.createEl("input", {
			cls: "dndbi-hpmodal-number-input",
			attr: {
				type: "number",
				value: String(tracker.currentHp),
				min: "0",
				max: String(tracker.maxHp),
			},
		});
		currentInputEl.addEventListener("change", () => {
			tracker.currentHp = Math.max(0, Math.min(tracker.maxHp, Number(currentInputEl.value)));
			updateDisplay();
		});

		const minusBtn = currentCtrlEl.createEl("button", { text: "−5", cls: "dndbi-hpmodal-step-btn" });
		minusBtn.addEventListener("click", () => {
			tracker.currentHp = Math.max(0, tracker.currentHp - 5);
			currentInputEl.value = String(tracker.currentHp);
			updateDisplay();
		});

		const minusOneBtn = currentCtrlEl.createEl("button", { text: "−1", cls: "dndbi-hpmodal-step-btn" });
		minusOneBtn.addEventListener("click", () => {
			tracker.currentHp = Math.max(0, tracker.currentHp - 1);
			currentInputEl.value = String(tracker.currentHp);
			updateDisplay();
		});

		const plusOneBtn = currentCtrlEl.createEl("button", { text: "+1", cls: "dndbi-hpmodal-step-btn" });
		plusOneBtn.addEventListener("click", () => {
			tracker.currentHp = Math.min(tracker.maxHp, tracker.currentHp + 1);
			currentInputEl.value = String(tracker.currentHp);
			updateDisplay();
		});

		const plusFiveBtn = currentCtrlEl.createEl("button", { text: "+5", cls: "dndbi-hpmodal-step-btn" });
		plusFiveBtn.addEventListener("click", () => {
			tracker.currentHp = Math.min(tracker.maxHp, tracker.currentHp + 5);
			currentInputEl.value = String(tracker.currentHp);
			updateDisplay();
		});

		// ── Temporary HP Controls ────────────────────────────────────────────
		contentEl.createEl("h3", { text: "Temporary HP" });

		const tempCtrlEl = contentEl.createDiv({ cls: "dndbi-hpmodal-ctrl-row" });

		const tempInputEl = tempCtrlEl.createEl("input", {
			cls: "dndbi-hpmodal-number-input",
			attr: {
				type: "number",
				value: String(tracker.tempHp),
				min: "0",
			},
		});
		tempInputEl.addEventListener("change", () => {
			tracker.tempHp = Math.max(0, Number(tempInputEl.value));
			updateDisplay();
		});

		const tempClearBtn = tempCtrlEl.createEl("button", { text: "Clear", cls: "dndbi-hpmodal-step-btn" });
		tempClearBtn.addEventListener("click", () => {
			tracker.tempHp = 0;
			tempInputEl.value = "0";
			updateDisplay();
		});

		// ── Max HP Setup ─────────────────────────────────────────────────────
		contentEl.createEl("h3", { text: "Max HP" });

		const maxCtrlEl = contentEl.createDiv({ cls: "dndbi-hpmodal-ctrl-row" });

		const maxInputEl = maxCtrlEl.createEl("input", {
			cls: "dndbi-hpmodal-number-input",
			attr: {
				type: "number",
				value: String(tracker.maxHp),
				min: "1",
			},
		});
		maxInputEl.addEventListener("change", () => {
			tracker.maxHp = Math.max(1, Number(maxInputEl.value));
			tracker.currentHp = Math.min(tracker.currentHp, tracker.maxHp);
			currentInputEl.value = String(tracker.currentHp);
			updateDisplay();
		});

		// Initial display
		updateDisplay();
	}

	onClose() {
		this.contentEl.empty();
	}
}

// ─── Dice Roller Modal ────────────────────────────────────────────────────────

class DiceRollerModal extends Modal {
	plugin: InstanceType<typeof Plugin> & {
		rollHistory: DiceRoll[];
	};
	filterDie: string | null = null;
	private historyEl!: HTMLElement;
	private statsEl!: HTMLElement;

	constructor(app: App, plugin: DiceRollerModal["plugin"]) {
		super(app);
		this.plugin = plugin;
	}

	onOpen() {
		const { contentEl } = this;
		contentEl.empty();

		contentEl.createEl("h2", { text: "🎲 Dice Roller" });

		// ── Die buttons ─────────────────────────────────────────────────────
		const dice: { label: string; sides: number }[] = [
			{ label: "d4",   sides: 4   },
			{ label: "d6",   sides: 6   },
			{ label: "d8",   sides: 8   },
			{ label: "d10",  sides: 10  },
			{ label: "d12",  sides: 12  },
			{ label: "d20",  sides: 20  },
			{ label: "d100", sides: 100 },
		];

		const btnGrid = contentEl.createDiv({ cls: "dndbi-dice-btn-grid" });

		// ── Result display ───────────────────────────────────────────────────
		const resultEl = contentEl.createDiv({ cls: "dndbi-dice-result" });
		resultEl.setText("—");

		const subtitleEl = contentEl.createDiv({ cls: "dndbi-dice-subtitle" });

		for (const die of dice) {
			const btn = btnGrid.createEl("button", {
				text: die.label,
				cls: "mod-cta dndbi-dice-btn",
			});
			btn.addEventListener("click", () => {
				const roll = Math.floor(Math.random() * die.sides) + 1;
				const now = new Date();
				const timestamp = now.toLocaleString();

				this.plugin.rollHistory.unshift({
					die: die.label,
					result: roll,
					modifier: 0,
					label: die.label,
					timestamp,
				});
				if (this.plugin.rollHistory.length > 50)
					this.plugin.rollHistory.length = 50;

				resultEl.setText(`${roll}`);
				subtitleEl.setText(`${die.label} rolled at ${timestamp}`);

				new Notice(`🎲 ${die.label}: ${roll}`, 4000);

				this.renderHistory();
			});
		}

		// ── History ──────────────────────────────────────────────────────────
		contentEl.createEl("h3", { text: "Roll History" });

		// ── History controls (filter, export, stats) ────────────────────────
		const controlsEl = contentEl.createDiv({ cls: "dndbi-dice-controls" });

		const filterLabel = controlsEl.createEl("label", { cls: "dndbi-dice-filter-label" });
		filterLabel.setText("Filter:");
		const filterSelect = filterLabel.createEl("select", { cls: "dndbi-dice-filter-select" });
		filterSelect.add(new Option("All dice", ""));
		for (const die of dice) {
			filterSelect.add(new Option(die.label, die.label));
		}
		filterSelect.addEventListener("change", () => {
			this.filterDie = filterSelect.value || null;
			this.renderHistory();
		});

		const exportBtn = controlsEl.createEl("button", { text: "Export CSV", cls: "dndbi-dice-ctrl-btn" });
		exportBtn.addEventListener("click", () => this.exportHistoryCSV());

		const copyBtn = controlsEl.createEl("button", { text: "Copy History", cls: "dndbi-dice-ctrl-btn" });
		copyBtn.addEventListener("click", () => {
			this.copyHistoryToClipboard().catch((err: unknown) => {
				console.error("Copy failed:", err);
			});
		});

		// ── History display ─────────────────────────────────────────────────
		this.historyEl = contentEl.createDiv({ cls: "dndbi-dice-history" });

		// ── Statistics section ───────────────────────────────────────────────
		this.statsEl = contentEl.createDiv({ cls: "dndbi-dice-stats" });

		const clearBtn = contentEl.createEl("button", { text: "Clear History", cls: "dndbi-dice-clear-btn" });
		clearBtn.addEventListener("click", () => {
			this.plugin.rollHistory = [];
			this.renderHistory();
		});

		this.renderHistory();
	}

	getFilteredHistory(): DiceRoll[] {
		if (!this.filterDie) return this.plugin.rollHistory;
		return this.plugin.rollHistory.filter((r: DiceRoll) => r.die === this.filterDie);
	}

	renderHistory() {
		const filtered = this.getFilteredHistory();

		this.historyEl.empty();
		if (filtered.length === 0) {
			this.historyEl.createDiv({
				text: "No rolls yet.",
				cls: "dndbi-dice-history-empty",
			});
		} else {
			for (const entry of filtered) {
				const row = this.historyEl.createDiv({ cls: "dndbi-dice-history-row" });
				const entryModStr = entry.modifier >= 0 ? `+${entry.modifier}` : `${entry.modifier}`;
				const entryTotal = entry.result + entry.modifier;
				row.createSpan({
					text: `🎲 ${entry.label}: ${entry.die}(${entry.result})${entry.modifier !== 0 ? entryModStr : ""} = ${entryTotal}`,
				});
				row.createSpan({
					text: entry.timestamp,
					cls: "dndbi-dice-history-ts",
				});
			}
		}

		this.updateStats(filtered, this.statsEl);
	}

	updateStats(filtered: DiceRoll[], statsEl: HTMLElement) {
		if (filtered.length === 0) {
			statsEl.setText("");
			return;
		}

		const results = filtered.map((r: DiceRoll) => r.result);
		const avg = (results.reduce((a: number, b: number) => a + b, 0) / results.length).toFixed(2);
		const max = Math.max(...results);
		const min = Math.min(...results);
		const nat20s = results.filter((r: number) => r === 20).length;
		const nat1s  = results.filter((r: number) => r === 1).length;

		const freq: Record<string, number> = {};
		results.forEach((r: number) => {
			freq[r] = (freq[r] ?? 0) + 1;
		});
		const mode = Object.entries(freq).sort((a, b) => b[1] - a[1])[0];
		const modeStr = mode ? `${mode[0]} (${mode[1]}×)` : "—";

		let statsText = `Avg: ${avg} | Max: ${max} | Min: ${min} | Mode: ${modeStr}`;
		if (nat20s > 0) statsText += ` | 🎉 ${nat20s}×`;
		if (nat1s  > 0) statsText += ` | 💀 ${nat1s}×`;

		statsEl.setText(statsText);
	}

	exportHistoryCSV() {
		const filtered = this.getFilteredHistory();
		if (filtered.length === 0) {
			new Notice("No rolls to export.", 2000);
			return;
		}

		let csv = "Die,Result,Modifier,Total,Timestamp\n";
		for (const entry of filtered) {
			const total = entry.result + entry.modifier;
			csv += `${entry.die},${entry.result},${entry.modifier},${total},"${entry.timestamp}"\n`;
		}

		const blob = new Blob([csv], { type: "text/csv" });
		const url  = URL.createObjectURL(blob);
		const a    = document.body.createEl("a", {
			attr: {
				href: url,
				download: `roll-history-${new Date().toISOString().split("T")[0]}.csv`,
			},
		});
		a.click();
		a.remove();
		URL.revokeObjectURL(url);
		new Notice("History exported as CSV.", 2000);
	}

	async copyHistoryToClipboard() {
		const filtered = this.getFilteredHistory();
		if (filtered.length === 0) {
			new Notice("No rolls to copy.", 2000);
			return;
		}

		let text = "Roll History:\n";
		for (const entry of filtered) {
			const modStr = entry.modifier >= 0 ? `+${entry.modifier}` : `${entry.modifier}`;
			const total  = entry.result + entry.modifier;
			text += `${entry.die}(${entry.result})${entry.modifier !== 0 ? modStr : ""} = ${total} [${entry.timestamp}]\n`;
		}

		await navigator.clipboard.writeText(text);
		new Notice("History copied to clipboard.", 2000);
	}

	onClose() {
		this.contentEl.empty();
	}
}

// ─── 5etools data fetcher ──────────────────────────────────────────────────────
async function fetch5eData(
	baseUrl: string,
	type: "spells" | "items" | "classfeature" | "races",
	name: string
): Promise<Record<string, unknown> | null> {
	const clean = baseUrl.replace(/\/$/, "");
	const urls: Record<string, string> = {
		spells:       `${clean}/data/spells/spells-phb.json`,
		items:        `${clean}/data/items.json`,
		classfeature: `${clean}/data/classfeature.json`,
		races:        `${clean}/data/races.json`,
	};
	try {
		const resp = await requestUrl({ url: urls[type], headers: { Accept: "application/json" } });
		if (resp.status < 200 || resp.status >= 300) return null;
		const json = resp.json as Record<string, unknown>;
		const keyMap: Record<string, string> = {
			spells:       "spell",
			items:        "item",
			classfeature: "classFeature",
			races:        "race",
		};
		const raw = json[keyMap[type]];
		if (!Array.isArray(raw)) return null;
		const arr = raw as Array<Record<string, unknown>>;
		const lower = name.toLowerCase();
		return arr.find((e) => typeof e["name"] === "string" && e["name"].toLowerCase() === lower) ?? null;
	} catch {
		return null;
	}
}

function render5eDescription(entry: Record<string, unknown>): string {
	const entries = entry["entries"];
	if (!Array.isArray(entries)) {
		return typeof entry["desc"] === "string" ? entry["desc"] : "";
	}
	return (entries as Array<unknown>).map((e) => {
		if (typeof e === "string") return e;
		if (typeof e !== "object" || e === null) return JSON.stringify(e);
		const obj = e as Record<string, unknown>;
		if (obj["type"] === "entries") {
			const subEntries = Array.isArray(obj["entries"])
				? (obj["entries"] as string[]).join("\n")
				: "";
			const subName = typeof obj["name"] === "string" ? obj["name"] : "";
			return `**${subName}**\n${subEntries}`;
		}
		if (obj["type"] === "list") {
			const items = Array.isArray(obj["items"]) ? (obj["items"] as string[]) : [];
			return items.map((i) => `• ${i}`).join("\n");
		}
		if (obj["type"] === "table") {
			const cols = Array.isArray(obj["colLabels"]) ? (obj["colLabels"] as string[]) : [];
			const rows = Array.isArray(obj["rows"])    ? (obj["rows"]    as string[][]) : [];
			return (
				`| ${cols.join(" | ")} |\n` +
				`|${cols.map(() => "---").join("|")}|\n` +
				rows.map((r) => `| ${r.join(" | ")} |`).join("\n")
			);
		}
		return JSON.stringify(e);
	}).join("\n\n");
}

// ─── Full Interactive Character Sheet Modal ────────────────────────────────────

class FullCharacterSheetModal extends Modal {
	plugin: InstanceType<typeof Plugin> & {
		rollHistory: DiceRoll[];
		pluginState: Map<string, string>;
		hpTracking: Map<string, { maxHp: number; currentHp: number; tempHp: number }>;
		pluginSettings: { fiveEtoolsEnabled: boolean; fiveEtoolsBaseUrl: string };
	};
	char: DdbCharacter;
	stats: Record<string, number>;
	pb: number;
	derived: CachedDerived;
	rollLog: Array<{ text: string; ts: string }> = [];

	constructor(
		app: App,
		plugin: FullCharacterSheetModal["plugin"],
		char: DdbCharacter,
		stats: Record<string, number>,
		pb: number,
		derived: CachedDerived = {},
	) {
		super(app);
		this.plugin = plugin;
		this.char   = char;
		this.stats  = stats;
		this.pb     = pb;
		this.derived = derived;
		this.modalEl.setCssStyles({
			width:     "min(900px, 95vw)",
			maxHeight: "92vh",
			overflowY: "auto",
		});
	}

	// ── Roll helpers ─────────────────────────────────────────────────────────

	private mod(score: number): number { return Math.floor((score - 10) / 2); }
	private modStr(n: number): string { return n >= 0 ? `+${n}` : `${n}`; }

	private rollD20(modifier: number, label: string): void {
		const raw = Math.floor(Math.random() * 20) + 1;
		const total = raw + modifier;
		const modStr = this.modStr(modifier);
		const text = `🎲 ${label}: d20(${raw})${modStr} = ${total}`;
		const isCrit = raw === 20;
		const isFumble = raw === 1;
		const ts = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
		this.rollLog.unshift({ text: (isCrit ? "🎉 " : isFumble ? "💀 " : "") + text, ts });
		if (this.rollLog.length > 30) this.rollLog.length = 30;
		this.refreshRollLog();
		new Notice(text, 4000);
		// Also push to plugin-wide history
		this.plugin.rollHistory.unshift({ die: "d20", result: raw, modifier, label, timestamp: new Date().toLocaleString() });
	}

	private rollDamage(dice: string | null, bonus: number, label: string): void {
		if (!dice) {
			new Notice(`${label}: no damage dice`, 2000);
			return;
		}
		const match = dice.match(/^(\d+)d(\d+)$/);
		if (!match) { new Notice(`${label}: ${dice}+${bonus}`, 2000); return; }
		let total = bonus;
		const rolls: number[] = [];
		const count = parseInt(match[1]);
		const sides = parseInt(match[2]);
		for (let i = 0; i < count; i++) {
			const r = Math.floor(Math.random() * sides) + 1;
			rolls.push(r);
			total += r;
		}
		const bonusStr = bonus !== 0 ? (bonus >= 0 ? `+${bonus}` : `${bonus}`) : "";
		const text = `🎲 ${label} DMG: [${rolls.join(",")}]${bonusStr} = ${total}`;
		const ts = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
		this.rollLog.unshift({ text, ts });
		if (this.rollLog.length > 30) this.rollLog.length = 30;
		this.refreshRollLog();
		new Notice(text, 4000);
	}

	private rollLogEl: HTMLElement | null = null;

	private refreshRollLog(): void {
		if (!this.rollLogEl) return;
		this.rollLogEl.empty();
		if (this.rollLog.length === 0) {
			const empty = this.rollLogEl.createDiv({ text: "No rolls yet." });
			empty.addClass("dndbi-cs-roll-empty");
			return;
		}
		for (const entry of this.rollLog) {
			const row = this.rollLogEl.createDiv();
			row.addClass("dndbi-cs-roll-row");
			row.createSpan().setText(entry.text);
			const ts = row.createSpan();
			ts.setText(entry.ts);
			ts.addClass("dndbi-cs-roll-ts");
		}
	}

	// ── HP state ─────────────────────────────────────────────────────────────

	private loadHP(): HPState {
		const key = `dnd-hp-${this.char.id}`;
		const conScore = this.stats["con"] ?? 10;
		const totalLevel = calcLevel(this.char.classes ?? []);
		const allMods = getAllModifiers(this.char);
		try {
			const raw = this.plugin.pluginState.get(key);
			if (raw) {
				const s = JSON.parse(raw) as HPState;
				const hp = calcHP(this.char, conScore, totalLevel, allMods);
				s.max = hp.max;
				return s;
			}
		} catch { /* */ }
		const hp = calcHP(this.char, conScore, totalLevel, allMods);
		return { max: hp.max, current: hp.current, temp: hp.temp, dsS: 0, dsF: 0, log: [] };
	}

	private saveHP(s: HPState): void {
		this.plugin.pluginState.set(`dnd-hp-${this.char.id}`, JSON.stringify(s));
	}

	// ── Section builders ─────────────────────────────────────────────────────

	private sectionEl(parent: HTMLElement, title: string): HTMLElement {
		const wrap = parent.createDiv();
		wrap.addClass("dndbi-cs-section");
		const hdr = wrap.createDiv();
		hdr.addClass("dndbi-cs-section-hdr");
		hdr.setText(title);
		return wrap;
	}

	private pill(parent: HTMLElement, label: string, value: string, sub?: string): void {
		const p = parent.createDiv();
		p.addClass("dndbi-cs-pill");
		const lbl = p.createDiv();
		lbl.setText(label);
		lbl.addClass("dndbi-cs-pill-label");
		const val = p.createDiv();
		val.setText(value);
		val.addClass("dndbi-cs-pill-value");
		if (sub) {
			const s = p.createDiv();
			s.setText(sub);
			s.addClass("dndbi-cs-pill-sub");
		}
	}

	private rollBtn(parent: HTMLElement, label: string, modifier: number): HTMLButtonElement {
		const btn = parent.createEl("button");
		btn.setText(`${this.modStr(modifier)}`);
		btn.addClass("dndbi-cs-roll-btn");
		btn.addEventListener("mouseenter", () => { btn.addClass("dndbi-cs-roll-btn--active"); });
		btn.addEventListener("mouseleave", () => { btn.removeClass("dndbi-cs-roll-btn--active"); });
		btn.addEventListener("click", () => this.rollD20(modifier, label));
		return btn;
	}

	// Always renders a badge — every roll has an explicit imported status
	// from D&D Beyond (advantage / none / disadvantage), not just the
	// advantage/disadvantage cases.
	private advBadge(parent: HTMLElement, advState: AdvState): HTMLElement {
		const badge = parent.createSpan();
		const variant = advState === "advantage" ? "is-advantage" : advState === "disadvantage" ? "is-disadvantage" : "is-none";
		badge.setText(advState === "advantage" ? "▲A" : advState === "disadvantage" ? "▼D" : "–N");
		badge.addClass("dndbi-cs-adv-badge", variant);
		badge.setAttr("title", advState === "advantage" ? "Advantage" : advState === "disadvantage" ? "Disadvantage" : "No advantage/disadvantage");
		return badge;
	}

	// ── onOpen ───────────────────────────────────────────────────────────────

	onOpen(): void {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.addClass("dndbi-cs-content");

		const char = this.char;
		const stats = this.stats;
		const pb = this.pb;

		const classes: DdbClass[] = char.classes ?? [];
		const totalLevel = calcLevel(classes);
		const classString = classes.map((c) => `${c.definition?.name ?? "?"} ${c.level ?? 0}`).join(" / ");
		const raceName = char.race?.fullName ?? char.race?.baseName ?? "Unknown";
		const sheetAllMods = getAllModifiers(char);
		const sheetStatsById: Record<number, number> = { 1: stats.str, 2: stats.dex, 3: stats.con, 4: stats.int, 5: stats.wis, 6: stats.cha };
		// Prefer values computed at import time (they survive an Obsidian restart,
		// when `char` is rebuilt from frontmatter without modifiers/inventory).
		const ac = this.derived.ac ?? calcAC(char, stats.dex, sheetStatsById, sheetAllMods);
		const speed = char.race?.weightSpeeds?.normal?.walk ?? 30;
		const initMod = this.derived.initiative ?? calcInitiative(char, stats.dex, pb, sheetAllMods);
		const hpState = this.loadHP();

		const allMods = getAllModifiers(char);

		// ── Layout: two columns on wide, single on narrow ────────────────────
		const root = contentEl.createDiv();
		root.addClass("dndbi-cs-root");

		const mainCol = root.createDiv();
		mainCol.addClass("dndbi-cs-main-col");

		const sideCol = root.createDiv();
		sideCol.addClass("dndbi-cs-side-col");

		// ════════════════════════════════════════════════════════════════════
		// HEADER
		// ════════════════════════════════════════════════════════════════════
		const header = mainCol.createDiv();
		header.addClass("dndbi-cs-header");

		if (char.avatarUrl) {
			const avatar = header.createEl("img");
			avatar.src = char.avatarUrl;
			avatar.addClass("dndbi-cs-avatar");
		}

		const headerText = header.createDiv();
		const nameEl = headerText.createDiv();
		nameEl.setText(char.name ?? "Unknown");
		nameEl.addClass("dndbi-cs-char-name");
		const subEl = headerText.createDiv();
		subEl.setText(`${classString} • ${raceName} • Level ${totalLevel}`);
		subEl.addClass("dndbi-cs-char-sub");

		const closeBtn = header.createEl("button");
		closeBtn.setText("✕ Close");
		closeBtn.addClass("dndbi-cs-close-btn");
		closeBtn.addEventListener("click", () => this.close());

		// ════════════════════════════════════════════════════════════════════
		// CORE STATS ROW
		// ════════════════════════════════════════════════════════════════════
		const coreSection = this.sectionEl(mainCol, "Core Stats");
		const coreRow = coreSection.createDiv();
		coreRow.addClass("dndbi-cs-core-row");
		this.pill(coreRow, "HP", `${hpState.current}/${hpState.max}`, hpState.temp > 0 ? `+${hpState.temp} temp` : undefined);
		this.pill(coreRow, "AC", String(ac));
		this.pill(coreRow, "Speed", `${speed} ft`);
		this.pill(coreRow, "Initiative", this.modStr(initMod));
		this.pill(coreRow, "Prof. Bonus", `+${pb}`);

		// ════════════════════════════════════════════════════════════════════
		// HP TRACKER (inline in sheet)
		// ════════════════════════════════════════════════════════════════════
		const hpSection = this.sectionEl(mainCol, "HP Tracker");
		const hpWrap = hpSection.createDiv();
		hpWrap.addClass("dndbi-cs-hp-wrap");

		// HP bar
		const barWrap = hpWrap.createDiv();
		barWrap.addClass("dndbi-hp-bar-wrap");
		const barFill = barWrap.createDiv();
		barFill.addClass("dndbi-hp-bar-fill");
		const barLbl = barWrap.createDiv();
		barLbl.addClass("dndbi-hp-bar-label");

		const hpSt = { ...hpState };

		const dsSPips: HTMLElement[] = [];
		const dsFPips: HTMLElement[] = [];

		const renderHP = () => {
			const pct = Math.max(0, Math.min(100, (hpSt.current / hpSt.max) * 100));
			// Width is data-driven so we must set it inline; colour uses CSS classes.
			barFill.setCssStyles({ width: `${pct}%` });
			barFill.classList.toggle("is-high", pct > 50);
			barFill.classList.toggle("is-mid",  pct > 25 && pct <= 50);
			barFill.classList.toggle("is-low",  pct <= 25);
			barLbl.setText(`${hpSt.current} / ${hpSt.max} HP${hpSt.temp > 0 ? ` (+${hpSt.temp} temp)` : ""}`);
			// refresh core stat pill
			const hpPillVal = coreRow.querySelector<HTMLElement>(".dndbi-cs-pill-value");
			if (hpPillVal) hpPillVal.setText(`${hpSt.current}/${hpSt.max}`);
			// update death save pips
			dsSPips.forEach((p, i) => { p.toggleClass("is-filled", i < hpSt.dsS); });
			dsFPips.forEach((p, i) => { p.toggleClass("is-filled", i < hpSt.dsF); });
			this.saveHP(hpSt);
		};

		const addHPLog = (msg: string) => {
			const ts = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
			hpSt.log = hpSt.log ?? [];
			hpSt.log.unshift(`[${ts}] ${msg}`);
			if (hpSt.log.length > 20) hpSt.log.length = 20;
		};

		// dmg/heal row
		const dmgRow = hpWrap.createDiv();
		dmgRow.addClass("dndbi-cs-dmg-row");
		const amtInput = dmgRow.createEl("input", {
			cls: "dndbi-cs-amt-input",
			attr: { type: "number", min: "0", value: "1" },
		});
		const getAmt = () => Math.max(0, parseInt(amtInput.value, 10) || 0);

		const dmgBtn = dmgRow.createEl("button");
		dmgBtn.setText("⚔️ Damage");
		dmgBtn.addClass("dndbi-cs-dmg-btn");
		dmgBtn.addEventListener("click", () => {
			const n = getAmt(); const fromT = Math.min(hpSt.temp, n);
			hpSt.temp = hpSt.temp - fromT; hpSt.current = Math.max(0, hpSt.current - (n - fromT));
			addHPLog(`⚔️ −${n} dmg → ${hpSt.current} HP`); renderHP();
		});

		const healBtn = dmgRow.createEl("button");
		healBtn.setText("💚 Heal");
		healBtn.addClass("dndbi-cs-heal-btn");
		healBtn.addEventListener("click", () => {
			const n = getAmt(); hpSt.current = Math.min(hpSt.max, hpSt.current + n);
			addHPLog(`💚 +${n} heal → ${hpSt.current} HP`); renderHP();
		});

		// quick buttons
		const quickRow = hpWrap.createDiv();
		quickRow.addClass("dndbi-cs-quick-row");
		const qBtn = (lbl: string, d: number) => {
			const b = quickRow.createEl("button"); b.setText(lbl);
			b.addClass("dndbi-cs-quick-btn");
			b.addEventListener("click", () => {
				if (d < 0) { const ft = Math.min(hpSt.temp,-d); hpSt.temp-=ft; hpSt.current=Math.max(0,hpSt.current-(-d-ft)); addHPLog(`⚔️ ${d} → ${hpSt.current} HP`); }
				else if (d === 0) { hpSt.current=hpSt.max; addHPLog(`✨ Full rest → ${hpSt.max} HP`); }
				else { hpSt.current=Math.min(hpSt.max,hpSt.current+d); addHPLog(`💚 +${d} → ${hpSt.current} HP`); }
				renderHP();
			});
		};
		qBtn("−10",-10); qBtn("−5",-5); qBtn("−1",-1); qBtn("Full",0); qBtn("+1",1); qBtn("+5",5); qBtn("+10",10);

		// temp HP row
		const tmpRow = hpWrap.createDiv();
		tmpRow.addClass("dndbi-cs-tmp-row");
		const tmpLbl = tmpRow.createSpan(); tmpLbl.setText("Temp HP:"); tmpLbl.addClass("dndbi-cs-tmp-lbl");
		const tmpInput = tmpRow.createEl("input", {
			cls: "dndbi-cs-tmp-input",
			attr: { type: "number", min: "0", value: String(hpSt.temp) },
		});
		const setTmpBtn = tmpRow.createEl("button"); setTmpBtn.setText("Set");
		setTmpBtn.addClass("dndbi-cs-tmp-set-btn");
		setTmpBtn.addEventListener("click", () => { hpSt.temp = Math.max(0, parseInt(tmpInput.value,10)||0); addHPLog(`💙 Temp HP set to ${hpSt.temp}`); renderHP(); });
		const clrTmpBtn = tmpRow.createEl("button"); clrTmpBtn.setText("Clear");
		clrTmpBtn.addClass("dndbi-cs-tmp-clr-btn");
		clrTmpBtn.addEventListener("click", () => { hpSt.temp=0; tmpInput.value="0"; addHPLog("💙 Temp HP cleared"); renderHP(); });

		// death saves
		const dsSect = hpWrap.createDiv();
		dsSect.addClass("dndbi-cs-ds-sect");

		const makePips = (
			colorClass: "is-success" | "is-failure",
			pips: HTMLElement[],
			get: () => number,
			set: (n: number) => void,
		) => {
			const grp = dsSect.createDiv(); grp.addClass("dndbi-cs-ds-grp");
			for (let i = 1; i <= 3; i++) {
				const p = grp.createEl("button");
				const pipIndex = i;
				p.addClass("dndbi-cs-ds-pip", colorClass);
				p.addEventListener("click", () => { set(get() >= pipIndex ? pipIndex - 1 : pipIndex); renderHP(); });
				pips.push(p);
			}
		};
		makePips("is-success", dsSPips, () => hpSt.dsS, (n) => { hpSt.dsS=n; });
		makePips("is-failure", dsFPips, () => hpSt.dsF, (n) => { hpSt.dsF=n; });
		const dsRstBtn = dsSect.createEl("button"); dsRstBtn.setText("Reset Saves");
		dsRstBtn.addClass("dndbi-cs-ds-rst-btn");
		dsRstBtn.addEventListener("click", () => { hpSt.dsS=0; hpSt.dsF=0; addHPLog("🔄 Death saves reset"); renderHP(); });

		renderHP();

		// ════════════════════════════════════════════════════════════════════
		// ABILITY SCORES
		// ════════════════════════════════════════════════════════════════════
		const abilSection = this.sectionEl(mainCol, "Ability Scores");
		const abilGrid = abilSection.createDiv();
		abilGrid.addClass("dndbi-cs-abil-grid");

		const abilDefs: Array<{ key: keyof typeof stats; label: string }> = [
			{ key: "str", label: "STR" }, { key: "dex", label: "DEX" },
			{ key: "con", label: "CON" }, { key: "int", label: "INT" },
			{ key: "wis", label: "WIS" }, { key: "cha", label: "CHA" },
		];

		for (const { key, label } of abilDefs) {
			const score = stats[key];
			const modNum = this.mod(score);
			const card = abilGrid.createDiv();
			card.addClass("dndbi-cs-abil-card");
			card.addEventListener("mouseenter", () => { card.addClass("dndbi-cs-abil-card--hover"); });
			card.addEventListener("mouseleave", () => { card.removeClass("dndbi-cs-abil-card--hover"); });
			card.addEventListener("click", () => this.rollD20(modNum, `${label} Check`));
			const lbl = card.createDiv(); lbl.setText(label); lbl.addClass("dndbi-cs-abil-lbl");
			const scoreEl = card.createDiv(); scoreEl.setText(String(score)); scoreEl.addClass("dndbi-cs-abil-score");
			const modEl = card.createDiv(); modEl.setText(this.modStr(modNum)); modEl.addClass("dndbi-cs-abil-mod");
			const hint = card.createDiv(); hint.setText("click to roll"); hint.addClass("dndbi-cs-abil-hint");
		}

		// ════════════════════════════════════════════════════════════════════
		// SAVING THROWS
		// ════════════════════════════════════════════════════════════════════
		const saveSection = this.sectionEl(mainCol, "Saving Throws");
		const saveGrid = saveSection.createDiv();
		saveGrid.addClass("dndbi-cs-save-grid");

		const saveDefs: Array<{ key: keyof typeof stats; label: string; subType: string }> = [
			{ key: "str", label: "Strength",     subType: "strength-saving-throws" },
			{ key: "dex", label: "Dexterity",    subType: "dexterity-saving-throws" },
			{ key: "con", label: "Constitution", subType: "constitution-saving-throws" },
			{ key: "int", label: "Intelligence", subType: "intelligence-saving-throws" },
			{ key: "wis", label: "Wisdom",       subType: "wisdom-saving-throws" },
			{ key: "cha", label: "Charisma",     subType: "charisma-saving-throws" },
		];

		for (const { key, label, subType } of saveDefs) {
			const isProficient = allMods.some((m) => m.type === "proficiency" && m.subType === subType);
			const modNum = this.mod(stats[key]) + (isProficient ? pb : 0);
			const row = saveGrid.createDiv();
			row.addClass("dndbi-cs-save-row");
			const left = row.createDiv(); left.addClass("dndbi-cs-save-left");
			const dot = left.createSpan();
			dot.setText(isProficient ? "●" : "○");
			dot.addClass(isProficient ? "dndbi-cs-dot--prof" : "dndbi-cs-dot--none");
			const _lbl = left.createSpan(); _lbl.setText(label); _lbl.addClass("dndbi-cs-save-lbl");
			const advState = getAdvantageState(allMods, subType, "saving-throws");
			this.advBadge(left, advState);
			this.rollBtn(row, `${label} Save`, modNum);
		}

		// ════════════════════════════════════════════════════════════════════
		// SKILLS (includes Jack of All Trades)
		// ════════════════════════════════════════════════════════════════════
		const skillSection = this.sectionEl(mainCol, "Skills");
		const skillGrid = skillSection.createDiv();
		skillGrid.addClass("dndbi-cs-skill-grid");

		for (const skill of computeSkills(char, stats, pb)) {
			const row = skillGrid.createDiv();
			row.addClass("dndbi-cs-skill-row");
			const left = row.createDiv(); left.addClass("dndbi-cs-save-left");
			const dot = left.createSpan();
			dot.setText(skill.expertise ? "★" : skill.prof ? "●" : skill.half ? "◐" : "○");
			dot.addClass(skill.expertise ? "dndbi-cs-dot--expert" : skill.prof || skill.half ? "dndbi-cs-dot--prof" : "dndbi-cs-dot--none");
			const _lbl = left.createSpan(); _lbl.setText(skill.name); _lbl.addClass("dndbi-cs-skill-lbl");
			this.advBadge(left, skill.adv);
			this.rollBtn(row, `${skill.name} Check`, skill.bonus);
		}

		// Equipped / unequipped state of every item. Loaded before the Actions section so
		// toggling an item in Equipment shows or hides its attack right away.
		const inventory = char.inventory ?? [];
		const customItems = uniqueCustomItems(char);
		const eqKey = `dnd-eq-${char.id}`;
		const loadEq = (): Record<string, boolean> => {
			try {
				const raw = this.plugin.pluginState.get(eqKey) ?? "null";
				const parsed: unknown = JSON.parse(raw);
				if (parsed !== null && typeof parsed === "object") {
					return parsed as Record<string, boolean>;
				}
				return {};
			} catch { return {}; }
		};
		const saveEq = (d: Record<string, boolean>) => this.plugin.pluginState.set(eqKey, JSON.stringify(d));
		const eqState: Record<string, boolean> = loadEq();
		for (const item of inventory) {
			const def = item.definition; if (!def) continue;
			const k = itemKeyOf(def.name);
			if (!(k in eqState)) eqState[k] = item.equipped ?? false;
		}

		// ════════════════════════════════════════════════════════════════════
		// ACTIONS & ATTACKS (weapons follow the equipped toggles in Equipment)
		// ════════════════════════════════════════════════════════════════════
		const allActions = extractActions(char, stats, pb, false);
		const actSection = this.sectionEl(mainCol, "Actions & Attacks");
		const actList = actSection.createDiv();
		const renderActions = (): void => {
			actList.empty();
			for (const action of allActions) {
				if (action.itemKey !== undefined && !eqState[action.itemKey]) continue;
				const row = actList.createDiv();
				row.addClass("dndbi-cs-action-row");
				const nameEl = row.createSpan();
				nameEl.setText(`${action.isSpell ? "✨" : "⚔️"} ${action.name}`);
				nameEl.addClass("dndbi-cs-action-name");
				if (action.notes) {
					const notesEl = row.createSpan(); notesEl.setText(action.notes);
					notesEl.addClass("dndbi-cs-action-notes");
				}
				if (action.attackBonus != null) {
					const atkBonus = action.attackBonus;
					const atkBtn = row.createEl("button");
					atkBtn.setText(`🎲 ATK ${this.modStr(atkBonus)}`);
					atkBtn.addClass("dndbi-cs-atk-btn");
					atkBtn.addEventListener("click", () => this.rollD20(atkBonus, `${action.name} Attack`));
				}
				const hasDmg = action.damageDice != null || action.damageBonus !== 0;
				if (hasDmg) {
					const dmgStr = action.damageDice
						? `${action.damageDice}${action.damageBonus !== 0 ? this.modStr(action.damageBonus) : ""}`
						: `${action.damageBonus}`;
					const dmgBtnEl = row.createEl("button");
					dmgBtnEl.setText(`🎲 DMG ${dmgStr}`);
					dmgBtnEl.addClass("dndbi-cs-dmg-action-btn");
					dmgBtnEl.addEventListener("click", () => this.rollDamage(action.damageDice, action.damageBonus, action.name));

					// 5etools weapon lookup
					if (this.plugin.pluginSettings.fiveEtoolsEnabled) {
						const infoBtn = row.createEl("button"); infoBtn.setText("📖");
						infoBtn.title = "Fetch from 5etools";
						infoBtn.addClass("dndbi-cs-info-btn");
						infoBtn.addEventListener("click", () => {
							void (async () => {
								infoBtn.setText("⏳"); infoBtn.disabled = true;
								const entry = await fetch5eData(this.plugin.pluginSettings.fiveEtoolsBaseUrl, "items", action.name);
								infoBtn.setText("📖"); infoBtn.disabled = false;
								if (!entry) { new Notice(`No 5etools entry found for "${action.name}"`, 2000); return; }
								new FiveEDataModal(this.app, action.name, render5eDescription(entry)).open();
							})();
						});
					}
				}
			}
		};
		renderActions();

		// ════════════════════════════════════════════════════════════════════
		// SPELL SLOTS + SPELLS
		// ════════════════════════════════════════════════════════════════════
		const usefulSlots = getSpellSlots(char);
		if (usefulSlots.length) {
			const slotSection = this.sectionEl(mainCol, "Spell Slots");
			const slotKey = `dnd-slots-${char.id}`;
			// First open after an import: start from the used slots D&D Beyond reports.
			const seedSlots = (): Record<number, number> => {
				const seed: Record<number, number> = {};
				for (const s of usefulSlots) seed[s.level] = s.used;
				return seed;
			};
			const loadSlots = (): Record<number, number> => {
				try {
					const raw = this.plugin.pluginState.get(slotKey);
					if (raw === undefined) return seedSlots();
					const parsed: unknown = JSON.parse(raw);
					if (parsed !== null && typeof parsed === "object") {
						return parsed as Record<number, number>;
					}
					return seedSlots();
				} catch { return seedSlots(); }
			};
			const saveSlots = (d: Record<number, number>) => this.plugin.pluginState.set(slotKey, JSON.stringify(d));
			const usedSlots: Record<number, number> = loadSlots();

			for (const slot of usefulSlots) {
				const lvl = slot.level;
				const maxPips = slot.max;
				const slotRow = slotSection.createDiv();
				slotRow.addClass("dndbi-cs-slot-row");
				const lvlLbl = slotRow.createSpan(); lvlLbl.setText(`Level ${lvl}`);
				lvlLbl.addClass("dndbi-cs-slot-lbl");
				const pipsEl = slotRow.createDiv(); pipsEl.addClass("dndbi-cs-slot-pips");
				const restBtn = slotRow.createEl("button"); restBtn.setText("Rest");
				restBtn.addClass("dndbi-cs-slot-rest-btn");

				const renderPips = () => {
					pipsEl.empty();
					const used = usedSlots[lvl] ?? 0;
					for (let i = 0; i < maxPips; i++) {
						const pip = pipsEl.createEl("button");
						const isUsed = i < used;
						pip.addClass("dndbi-cs-spell-pip");
						pip.setAttr("title", isUsed ? "Used — click to restore" : "Available — click to use");
						if (isUsed) { pip.addClass("dndbi-cs-spell-pip--used"); } else { pip.removeClass("dndbi-cs-spell-pip--used"); }
						pip.addEventListener("click", () => {
							const cur = usedSlots[lvl] ?? 0;
							usedSlots[lvl] = isUsed ? Math.max(0, cur - 1) : Math.min(maxPips, cur + 1);
							saveSlots(usedSlots); renderPips();
						});
					}
				};

				restBtn.addEventListener("click", () => { usedSlots[lvl] = 0; saveSlots(usedSlots); renderPips(); });
				renderPips();
			}
		}

		// Spells list
		const allSpells: DdbSpell[] = [];
		if (Array.isArray(char.classSpells)) {
			for (const cs of char.classSpells) for (const s of cs.spells ?? []) allSpells.push(s);
		}
		for (const src of ["race","background","feat","class","item"]) {
			for (const s of char.spells?.[src] ?? []) allSpells.push(s);
		}

		if (allSpells.length) {
			const spellSection = this.sectionEl(mainCol, "Spells");
			const byLevel: Map<number, DdbSpell[]> = new Map();
			for (const s of allSpells) {
				const lvl = s.definition?.level ?? 0;
				if (!byLevel.has(lvl)) byLevel.set(lvl, []);
				byLevel.get(lvl)?.push(s);
			}
			const levelNames = ["Cantrips","1st","2nd","3rd","4th","5th","6th","7th","8th","9th"];

			for (const [lvl, spells] of [...byLevel.entries()].sort((a,b) => a[0]-b[0])) {
				const lvlHdr = spellSection.createDiv(); lvlHdr.setText(levelNames[lvl] ?? `Level ${lvl}`);
				lvlHdr.addClass("dndbi-cs-spell-lvl-hdr");
				for (const spell of spells) {
					const def = spell.definition; if (!def) continue;
					const sRow = spellSection.createDiv();
					sRow.addClass("dndbi-cs-spell-row");
					sRow.addEventListener("mouseenter", () => { sRow.addClass("dndbi-cs-spell-row--hover"); });
					sRow.addEventListener("mouseleave", () => { sRow.removeClass("dndbi-cs-spell-row--hover"); });

					const prepDot = sRow.createSpan(); prepDot.setText(spell.prepared ? "●" : "○");
					prepDot.addClass(spell.prepared ? "dndbi-cs-dot--prof" : "dndbi-cs-dot--none");
					prepDot.addClass("dndbi-cs-spell-prep-dot");
					const spellName = sRow.createSpan(); spellName.setText(def.name ?? "Unknown");
					spellName.addClass("dndbi-cs-spell-name");
					const school = sRow.createSpan(); school.setText(def.school ?? "");
					school.addClass("dndbi-cs-spell-school");
					if (def.concentration) {
						// "C" marks a concentration spell
						const conc = sRow.createSpan(); conc.setText("C");
						conc.setAttr("title", "Concentration");
						conc.addClass("dndbi-cs-spell-conc");
					}

					const descEl = spellSection.createDiv();
					descEl.addClass("dndbi-cs-spell-desc");
					let expanded = false;
					let fetched = false;

					sRow.addEventListener("click", () => {
						void (async () => {
							expanded = !expanded;
							if (expanded) { descEl.addClass("dndbi-cs-spell-desc--open"); } else { descEl.removeClass("dndbi-cs-spell-desc--open"); }
							if (expanded && !fetched) {
								fetched = true;
								if (def.description) {
									descEl.setText(stripHtml(def.description));
								} else if (this.plugin.pluginSettings.fiveEtoolsEnabled) {
									descEl.setText("⏳ Fetching from 5etools…");
									const entry = await fetch5eData(this.plugin.pluginSettings.fiveEtoolsBaseUrl, "spells", def.name ?? "");
									descEl.setText(entry ? render5eDescription(entry) : "No description available.");
								} else {
									descEl.setText("No description available. Enable 5etools integration in settings to fetch spell descriptions.");
								}
							}
						})();
					});
				}
			}
		}

		// ════════════════════════════════════════════════════════════════════
		// EQUIPMENT
		// ════════════════════════════════════════════════════════════════════
		if (inventory.length || customItems.length) {
			const eqSection = this.sectionEl(mainCol, "Equipment");

			for (const item of inventory) {
				const def = item.definition; if (!def) continue;
				const itemKey = itemKeyOf(def.name);

				const iRow = eqSection.createDiv();
				iRow.addClass("dndbi-cs-eq-row");
				const toggle = iRow.createEl("button");
				const renderToggle = () => {
					toggle.setText(eqState[itemKey] ? "⚔️" : "🎒");
					toggle.title = eqState[itemKey] ? "Equipped — click to unequip" : "Unequipped — click to equip";
					if (!eqState[itemKey]) { iRow.addClass("dndbi-cs-eq-row--unequipped"); } else { iRow.removeClass("dndbi-cs-eq-row--unequipped"); }
				};
				toggle.addClass("dndbi-cs-eq-toggle");
				toggle.addEventListener("click", () => {
					eqState[itemKey] = !eqState[itemKey];
					saveEq(eqState);
					renderToggle();
					// Show or hide this weapon's attack without fetching from D&D Beyond again.
					renderActions();
				});
				renderToggle();

				const itemName = iRow.createSpan(); itemName.setText(def.name ?? "Unknown");
				itemName.addClass("dndbi-cs-eq-name");
				const qty = iRow.createSpan(); qty.setText(`×${item.quantity ?? 1}`);
				qty.addClass("dndbi-cs-eq-qty");
				const totalWeight = itemWeight(def, item.quantity ?? 1);
				if (totalWeight) {
					const wt = iRow.createSpan(); wt.setText(`${Number(totalWeight.toFixed(2))} lb`);
					wt.addClass("dndbi-cs-eq-wt");
				}

				// 5etools item lookup
				if (this.plugin.pluginSettings.fiveEtoolsEnabled) {
					const infoBtn = iRow.createEl("button"); infoBtn.setText("📖"); infoBtn.title = "Fetch from 5etools";
					infoBtn.addClass("dndbi-cs-info-btn");
					infoBtn.addEventListener("click", () => {
						void (async () => {
							infoBtn.setText("⏳"); infoBtn.disabled = true;
							const entry = await fetch5eData(this.plugin.pluginSettings.fiveEtoolsBaseUrl, "items", def.name ?? "");
							infoBtn.setText("📖"); infoBtn.disabled = false;
							if (!entry) { new Notice(`No 5etools entry for "${def.name}"`, 2000); return; }
							new FiveEDataModal(this.app, def.name ?? "Item", render5eDescription(entry)).open();
						})();
					});
				}
			}

			// Custom items not already listed in the inventory
			for (const item of customItems) {
				const iRow = eqSection.createDiv();
				iRow.addClass("dndbi-cs-eq-row");
				const icon = iRow.createSpan(); icon.setText("🎒");
				const itemName = iRow.createSpan(); itemName.setText(item.name ?? "Custom Item");
				itemName.addClass("dndbi-cs-eq-name");
				const qty = iRow.createSpan(); qty.setText(`×${item.quantity ?? 1}`);
				qty.addClass("dndbi-cs-eq-qty");
				if (item.weight) {
					const wt = iRow.createSpan(); wt.setText(`${Number((item.weight * (item.quantity ?? 1)).toFixed(2))} lb`);
					wt.addClass("dndbi-cs-eq-wt");
				}
			}
		}

		// ════════════════════════════════════════════════════════════════════
		// FEATURES & TRAITS — one section with three sub-headings:
		//   Class Features (grouped by class), Features (feats), Traits (racial)
		// ════════════════════════════════════════════════════════════════════
		const racialTraits = char.race?.racialTraits ?? [];
		const feats: DdbFeat[] = char.feats ?? [];
		const featureGroups = getClassFeatureList(char);

		if (classes.length || racialTraits.length || feats.length) {
			const featSection = this.sectionEl(mainCol, "Features & Traits");

			const subHeading = (title: string): void => {
				const h = featSection.createDiv();
				h.setText(title);
				h.addClass("dndbi-cs-subsect-hdr");
			};

			const makeFeat = (name: string, rawDesc: string | undefined, fetchType: "classfeature" | "races") => {
				const card = featSection.createDiv();
				card.addClass("dndbi-cs-feat-card");
				const hdr = card.createDiv();
				hdr.addClass("dndbi-cs-feat-hdr");
				const hdrSpan = hdr.createSpan(); hdrSpan.setText(name); hdrSpan.addClass("dndbi-cs-feat-hdr-name");
				const chevron = hdr.createSpan(); chevron.setText("▶"); chevron.addClass("dndbi-cs-feat-chevron");

				const body = card.createDiv();
				body.addClass("dndbi-cs-feat-body");

				let expanded = false; let fetched = false;

				hdr.addEventListener("click", () => {
					void (async () => {
						expanded = !expanded;
						if (expanded) { body.addClass("dndbi-cs-feat-body--open"); } else { body.removeClass("dndbi-cs-feat-body--open"); }
						if (expanded) { chevron.addClass("dndbi-cs-feat-chevron--open"); } else { chevron.removeClass("dndbi-cs-feat-chevron--open"); }
						if (expanded && !fetched) {
							fetched = true;
							if (rawDesc) {
								body.setText(stripHtml(rawDesc));
							} else if (this.plugin.pluginSettings.fiveEtoolsEnabled) {
								body.setText("⏳ Fetching from 5etools…");
								const entry = await fetch5eData(this.plugin.pluginSettings.fiveEtoolsBaseUrl, fetchType, name);
								body.setText(entry ? render5eDescription(entry) : "No description available.");
							} else {
								body.setText("Enable 5etools integration in settings to fetch descriptions.");
							}
						}
					})();
				});

				if (this.plugin.pluginSettings.fiveEtoolsEnabled) {
					const fetchBtn = hdr.createEl("button"); fetchBtn.setText("📖"); fetchBtn.title = "Refresh from 5etools";
					fetchBtn.addClass("dndbi-cs-feat-fetch-btn");
					fetchBtn.addEventListener("click", (e) => {
						e.stopPropagation();
						void (async () => {
							fetchBtn.setText("⏳"); fetchBtn.disabled = true;
							const entry = await fetch5eData(this.plugin.pluginSettings.fiveEtoolsBaseUrl, fetchType, name);
							fetchBtn.setText("📖"); fetchBtn.disabled = false;
							body.setText(entry ? render5eDescription(entry) : "No entry found.");
							body.addClass("dndbi-cs-feat-body--open");
							expanded = true;
							chevron.addClass("dndbi-cs-feat-chevron--open");
						})();
					});
				}
			};

			// 1) Class Features (only features at or below the class level)
			if (classes.length) {
				subHeading("Class Features");
				if (featureGroups.length) {
					for (const group of featureGroups) {
						const clsHdr = featSection.createDiv(); clsHdr.setText(`${group.className} (Level ${group.level})`);
						clsHdr.addClass("dndbi-cs-cls-hdr");
						for (const feature of group.features) {
							makeFeat(feature.name, feature.description, "classfeature");
						}
					}
				} else {
					// Rebuilt after a restart: no feature data until the next refresh.
					for (const cls of classes) {
						const clsHdr = featSection.createDiv(); clsHdr.setText(`${cls.definition?.name ?? "Unknown"} (Level ${cls.level ?? 0})`);
						clsHdr.addClass("dndbi-cs-cls-hdr");
					}
				}
			}

			// 2) Features (feats)
			if (feats.length) {
				subHeading("Features");
				for (const f of feats) {
					if (f.definition?.name) makeFeat(f.definition.name, f.definition.description, "classfeature");
				}
			}

			// 3) Traits (racial traits)
			if (racialTraits.length) {
				subHeading("Traits");
				for (const t of racialTraits) {
					if (t.definition?.name) makeFeat(t.definition.name, t.definition.description, "races");
				}
			}
		}

		// ════════════════════════════════════════════════════════════════════
		// SESSION NOTES (editable, persisted)
		// ════════════════════════════════════════════════════════════════════
		const notesSection = this.sectionEl(mainCol, "Session Notes");
		const notesKey = `dnd-notes-${char.id}`;
		const notesArea = notesSection.createEl("textarea");
		notesArea.value = this.plugin.pluginState.get(notesKey) ?? "";
		notesArea.placeholder = "Add your session notes here…";
		notesArea.addClass("dndbi-cs-notes-area");
		notesArea.addEventListener("input", () => this.plugin.pluginState.set(notesKey, notesArea.value));

		// ════════════════════════════════════════════════════════════════════
		// SIDEBAR: Roll Log + Currency + Proficiencies
		// ════════════════════════════════════════════════════════════════════
		const rollSection = this.sectionEl(sideCol, "Roll Log");
		const clearRollBtn = rollSection.createEl("button"); clearRollBtn.setText("Clear");
		clearRollBtn.addClass("dndbi-cs-roll-clr-btn");
		clearRollBtn.addEventListener("click", () => { this.rollLog = []; this.refreshRollLog(); });
		const rollLogContainer = rollSection.createDiv();
		rollLogContainer.addClass("dndbi-cs-roll-log");
		this.rollLogEl = rollLogContainer;
		this.refreshRollLog();

		// Currency
		const curr = char.currencies;
		if (curr) {
			const currSection = this.sectionEl(sideCol, "Currency");
			const currRow = currSection.createDiv(); currRow.addClass("dndbi-cs-curr-row");
			const coin = (lbl: string, val: number, colorClass: string) => {
				const c = currRow.createDiv();
					c.addClass("dndbi-cs-coin");
					c.addClass(colorClass);
				const cv = c.createSpan(); cv.setText(String(val)); cv.addClass("dndbi-cs-coin-val");
				const cl = c.createSpan(); cl.setText(lbl); cl.addClass("dndbi-cs-coin-lbl");
			};
			coin("CP", curr.cp ?? 0, "dndbi-cs-coin--cp");
			coin("SP", curr.sp ?? 0, "dndbi-cs-coin--sp");
			coin("EP", curr.ep ?? 0, "dndbi-cs-coin--ep");
			coin("GP", curr.gp ?? 0, "dndbi-cs-coin--gp");
			coin("PP", curr.pp ?? 0, "dndbi-cs-coin--pp");
		}

		// Proficiencies & Languages
		const profSection = this.sectionEl(sideCol, "Proficiencies & Languages");
		const profLists = collectProficiencies(char);
		const profNames = [...profLists.languages, ...profLists.armor, ...profLists.weapons, ...profLists.tools];
		if (profNames.length) {
			const profList = profSection.createDiv(); profList.addClass("dndbi-cs-prof-list");
			profNames.forEach((p) => {
				const chip = profList.createSpan(); chip.setText(p);
				chip.addClass("dndbi-cs-prof-chip");
			});
		}

		// 5etools status badge
		if (this.plugin.pluginSettings.fiveEtoolsEnabled) {
			const badge = sideCol.createDiv();
			badge.addClass("dndbi-cs-5e-badge");
			badge.setText(`📖 5etools: ${this.plugin.pluginSettings.fiveEtoolsBaseUrl}`);
		}
	}

	onClose(): void {
		this.contentEl.empty();
		this.rollLogEl = null;
	}
}

// ─── 5etools Data Popup Modal ──────────────────────────────────────────────────

class FiveEDataModal extends Modal {
	title: string;
	content: string;
	constructor(app: App, title: string, content: string) {
		super(app); this.title = title; this.content = content;
	}
	onOpen(): void {
		this.contentEl.createEl("h3", { text: this.title });
		const pre = this.contentEl.createDiv({ cls: "dndbi-5e-modal-content" });
		pre.setText(this.content);
	}
	onClose(): void { this.contentEl.empty(); }
}


// ─── Settings Tab ─────────────────────────────────────────────────────────────

class DnDBeyondSettingTab extends PluginSettingTab {
	plugin: InstanceType<typeof Plugin> & {
		pluginSettings: {
			outputFolder: string;
			includeSpells: boolean;
			includeEquipment: boolean;
			includeFeatures: boolean;
			includeBackstory: boolean;
			fiveEtoolsEnabled: boolean;
			fiveEtoolsBaseUrl: string;
		};
		saveSettings: () => Promise<void>;
	};

	constructor(app: App, plugin: DnDBeyondSettingTab["plugin"]) {
		super(app, plugin);
		this.plugin = plugin;
	}

	// Declarative settings API (Obsidian 1.13.0+): makes these settings findable in
	// Obsidian's in-app settings search. We use `render` (not `control`) for every
	// entry because our settings live on `this.plugin.pluginSettings`, not the
	// `this.plugin.settings` key the `control` shorthand auto-binds to (see the
	// comment above the plugin class for why it's named pluginSettings). `render`
	// hands us the row and lets us reuse the exact same Setting(...) wiring as
	// display() below, so both paths stay behaviourally identical. Kept in sync
	// manually with display() — see the pitfall note in the migration guide.
	getSettingDefinitions() {
		return [
			{
				name: "Output folder",
				desc: "Vault folder where character notes are saved (leave blank for vault root).",
				render: (setting: Setting) => {
					setting.addText((text) =>
						text
							.setPlaceholder("Characters")
							.setValue(this.plugin.pluginSettings.outputFolder)
							.onChange((value) => {
								this.plugin.pluginSettings.outputFolder = value;
								void this.plugin.saveSettings();
							})
					);
				},
			},
			{
				name: "Include spells",
				desc: "Import the full spell list and spell slots.",
				render: (setting: Setting) => {
					setting.addToggle((toggle) =>
						toggle.setValue(this.plugin.pluginSettings.includeSpells).onChange((value) => {
							this.plugin.pluginSettings.includeSpells = value;
							void this.plugin.saveSettings();
						})
					);
				},
			},
			{
				name: "Include equipment",
				desc: "Import the inventory / equipment table.",
				render: (setting: Setting) => {
					setting.addToggle((toggle) =>
						toggle.setValue(this.plugin.pluginSettings.includeEquipment).onChange((value) => {
							this.plugin.pluginSettings.includeEquipment = value;
							void this.plugin.saveSettings();
						})
					);
				},
			},
			{
				name: "Include features & traits",
				desc: "Import class features, racial traits, feats and character personality traits.",
				render: (setting: Setting) => {
					setting.addToggle((toggle) =>
						toggle.setValue(this.plugin.pluginSettings.includeFeatures).onChange((value) => {
							this.plugin.pluginSettings.includeFeatures = value;
							void this.plugin.saveSettings();
						})
					);
				},
			},
			{
				name: "Include backstory & notes",
				desc: "Import character backstory and campaign notes from D&D Beyond.",
				render: (setting: Setting) => {
					setting.addToggle((toggle) =>
						toggle.setValue(this.plugin.pluginSettings.includeBackstory).onChange((value) => {
							this.plugin.pluginSettings.includeBackstory = value;
							void this.plugin.saveSettings();
						})
					);
				},
			},
			{
				name: "Enable 5etools integration",
				desc: "Fetch rich descriptions for spells, items, class features, and racial traits from your self-hosted 5etools instance. Disabled by default.",
				render: (setting: Setting) => {
					setting.addToggle((toggle) =>
						toggle.setValue(this.plugin.pluginSettings.fiveEtoolsEnabled).onChange((value) => {
							this.plugin.pluginSettings.fiveEtoolsEnabled = value;
							void this.plugin.saveSettings();
						})
					);
				},
			},
			{
				name: "5etools base URL",
				desc: "Base URL of your self-hosted 5etools instance (e.g. https://5e.tools or http://localhost:5000). Only used when the integration is enabled.",
				render: (setting: Setting) => {
					setting.addText((text) =>
						text
							.setPlaceholder("https://5e.tools")
							.setValue(this.plugin.pluginSettings.fiveEtoolsBaseUrl)
							.onChange((value) => {
								this.plugin.pluginSettings.fiveEtoolsBaseUrl = value.trim();
								void this.plugin.saveSettings();
							})
					);
				},
			},
		];
	}

	// Classic PluginSettingTab API, required for the settings tab to render on
	// Obsidian versions before 1.13.0 (this plugin's minAppVersion is 1.12.0).
	// Reuses the exact same `render` closures as getSettingDefinitions() above,
	// so the two entry points can't drift out of sync.
	display(): void {
		const { containerEl } = this;
		containerEl.empty();
		for (const def of this.getSettingDefinitions()) {
			const setting = new Setting(containerEl).setName(def.name).setDesc(def.desc);
			def.render(setting);
		}
	}
}

// ─── Main Plugin ────────────────────────────────────────────────────────────
// This is the plugin's entry point. Obsidian instantiates this class (it must
// extend Plugin and be the default export) and calls onload() on startup.
//
// NOTE: the property is named `pluginSettings`, not `settings` — a class member
// literally named `settings` on a Plugin subclass collides (by name only) with an
// unrelated member on a newer Obsidian API surface, which trips up
// eslint-plugin-obsidianmd's no-unsupported-api rule even though this code never
// touches that API. Renaming sidesteps the false positive; functionality is
// unchanged. Every `this.plugin.settings` reference in the modal classes above
// was updated to `this.plugin.pluginSettings` to match.
export default class DnDBeyondImporterPlugin extends Plugin {
	pluginSettings!: DnDBeyondImporterSettings;
	charCache: Map<string, { char: DdbCharacter; stats: Record<string, number>; pb: number } & CachedDerived> = new Map();
	hpTracking: Map<string, { maxHp: number; currentHp: number; tempHp: number }> = new Map();
	// Backs the HP tracker widget, spell-slot pips, equipment toggles, and session
	// notes in the Interactive Character Sheet — replaces sessionStorage (see v1.1.1).
	pluginState: Map<string, string> = new Map();
	rollHistory: DiceRoll[] = [];

	async onload() {
		await this.loadSettings();

		// ── Restore charCache from vault notes after an Obsidian restart ──────────
		// charCache is in-memory only, so it's empty on every startup. Without this,
		// the "Open Interactive Character Sheet" button always says "Import the
		// character first" until the user hits Refresh — even though the note (and
		// all its frontmatter stats) already exists in the vault.
		// We wait for the metadata cache to be ready, then rebuild from frontmatter.
		this.app.workspace.onLayoutReady(() => {
			for (const file of this.app.vault.getMarkdownFiles()) {
				// Obsidian's frontmatter type is already Record<string, unknown> | undefined,
				// so a plain annotation (not an `as` cast) keeps every fm["..."] access
				// below type-safe without an unnecessary assertion.
				const fm: Record<string, unknown> | undefined =
					this.app.metadataCache.getFileCache(file)?.frontmatter;
				if (!fm?.["dndbeyond_id"]) continue;
				const rawId = fm["dndbeyond_id"];
				const id =
					typeof rawId === "string" ? rawId :
					typeof rawId === "number" ? String(rawId) :
					null;
				if (id === null) continue;
				if (this.charCache.has(id)) continue; // already populated (e.g. just imported)
				// Rebuild a minimal DdbCharacter from the frontmatter values so the
				// interactive sheet and HP tracker have all the numbers they need.
				const stats: Record<string, number> = {
					str: Number(fm["str"] ?? 10),
					dex: Number(fm["dex"] ?? 10),
					con: Number(fm["con"] ?? 10),
					int: Number(fm["int"] ?? 10),
					wis: Number(fm["wis"] ?? 10),
					cha: Number(fm["cha"] ?? 10),
				};
				const level = Number(fm["level"] ?? 1);
				const pb = profBonus(level);
				// The note writes max HP as `hp` (there is no `hp_max` key). Treat it as an
				// override so calcHP() returns it as-is instead of re-adding CON/level bonuses.
				const hpMax = Number(fm["hp"] ?? 10);
				const hpCurrent = Number(fm["hp_current"] ?? hpMax);
				// AC and initiative were computed from the full API data at import time.
				// The rebuilt character below has no modifiers/inventory, so it could not
				// re-derive them (e.g. natural armor, Alert) — reuse the stored values.
				const storedAc = fm["ac"] != null ? Number(fm["ac"]) : undefined;
				const storedInit = fm["initiative"] != null ? Number(fm["initiative"])
					: fm["modifier"] != null ? Number(fm["modifier"]) : undefined;
				// Spell slots are stored in the note as max/used arrays (index 0 = level 1).
				const toNumArr = (v: unknown): number[] => Array.isArray(v) ? v.map((x: unknown) => Number(x)) : [];
				const slotsMax = toNumArr(fm["spell_slots_max"]);
				const slotsUsed = toNumArr(fm["spell_slots_used"]);
				const restoredSlots: DdbSpellSlot[] = slotsMax.map((max, i) => ({ level: i + 1, max, used: slotsUsed[i] ?? 0 }));
				// Reconstruct a minimal DdbCharacter that satisfies FullCharacterSheetModal.
				// We only populate the fields the sheet actually reads; everything else
				// stays undefined (the sheet guards all optional accesses).
				const char: DdbCharacter = {
					id: Number(id),
					name: (fm["name"] as string | undefined) ?? "",
					avatarUrl: fm["avatar_url"] as string | undefined,
					baseHitPoints: hpMax,
					overrideHitPoints: hpMax,
					removedHitPoints: hpMax - hpCurrent,
					temporaryHitPoints: Number(fm["hp_temp"] ?? 0),
					currentXp: Number(fm["xp"] ?? 0),
					stats: [
						{ id: 1, value: stats.str },
						{ id: 2, value: stats.dex },
						{ id: 3, value: stats.con },
						{ id: 4, value: stats.int },
						{ id: 5, value: stats.wis },
						{ id: 6, value: stats.cha },
					],
					overrideStats: [],
					bonusStats: [],
					modifiers: {},
					classes: (() => {
						// Parse "Fighter 5 / Wizard 3" style class string back to DdbClass[]
						const classStr = (fm["class"] as string | undefined) ?? "";
						return classStr.split("/").map((part) => {
							const trimmed = part.trim();
							const m = trimmed.match(/^(.+?)\s+(\d+)$/);
							return {
								definition: { name: m ? m[1].trim() : trimmed },
								level: m ? parseInt(m[2]) : level,
							};
						});
					})(),
					race: {
						fullName: (fm["race"] as string | undefined) ?? "",
						weightSpeeds: { normal: { walk: Number(fm["speed"] ?? 30) } },
					},
					background: { definition: { name: (fm["background"] as string | undefined) ?? "" } },
					alignmentId: undefined,
					inventory: [],
					feats: [],
					classSpells: [],
					spellSlots: restoredSlots,
				};
				this.charCache.set(id, { char, stats, pb, ac: storedAc, initiative: storedInit });
			}
		});

		this.addSettingTab(new DnDBeyondSettingTab(this.app, this));

		this.addRibbonIcon("user-plus", "Import D&D Beyond character", () => {
			new ImportModal(this.app, this).open();
		});

		this.addRibbonIcon("dice", "Open Dice Roller", () => {
			new DiceRollerModal(this.app, this).open();
		});



		this.addCommand({
			id: "import-dndbeyond-character",
			name: "Import D&D Beyond character",
			callback: () => {
				new ImportModal(this.app, this).open();
			},
		});

		this.addCommand({
			id: "open-dice-roller",
			name: "Open Dice Roller",
			callback: () => {
				new DiceRollerModal(this.app, this).open();
			},
		});

		this.addCommand({
			id: "open-hp-tracker",
			name: "Open HP Tracker (legacy)",
			callback: () => {
				const firstId = this.charCache.keys().next().value;
				if (!firstId) {
					new Notice("Import a D&D Beyond character first.", 3000);
					return;
				}
				new HPTrackerModal(this.app, this, firstId).open();
			},
		});

		// ── HP Tracker Code Block Processor ───────────────────────────────────────
		this.registerMarkdownCodeBlockProcessor("dnd-hp-tracker", (source: string, el: HTMLElement) => {
			const params: Record<string, string> = {};
			for (const line of source.split("\n")) {
				const parts = line.split(":");
				const k = parts[0] ?? "";
				const v = parts[1] ?? "";
				if (k && v) params[k.trim()] = v.trim();
			}
			const charId  = params["charId"] ?? "0";
			const maxHp   = parseInt(params["maxHp"]     ?? "30", 10);
			const initCur = parseInt(params["currentHp"] ?? String(maxHp), 10);
			const initTmp = parseInt(params["tempHp"]    ?? "0",  10);
			const STORE_KEY = `dnd-hp-${charId}`;

			const loadState = (): HPState => {
				try {
					const raw = this.pluginState.get(STORE_KEY);
					if (raw) { const s = JSON.parse(raw) as HPState; s.max = maxHp; return s; }
				} catch { /* */ }
				return { max: maxHp, current: initCur, temp: initTmp, dsS: 0, dsF: 0, log: [] };
			};
			const saveState = (s: HPState) => this.pluginState.set(STORE_KEY, JSON.stringify(s));
			const state = loadState();

			const w = el.createDiv({ cls: "dndbi-hp-widget" });
			const hdr = w.createDiv({ cls: "dndbi-hp-header" });
			hdr.setText("❤️ HP Tracker");

			const barWrap = w.createDiv({ cls: "dndbi-hp-bar-wrap" });
			const barFill = barWrap.createDiv({ cls: "dndbi-hp-bar-fill" });
			const barLbl  = barWrap.createDiv({ cls: "dndbi-hp-bar-label" });
			const tempBadge = w.createDiv({ cls: "dndbi-hp-temp-badge" });

			const dsSuccessPips: HTMLButtonElement[] = [];
			const dsFailurePips: HTMLButtonElement[] = [];

			const render = () => {
				const pct = Math.max(0, Math.min(100, (state.current / state.max) * 100));
				barFill.style.width = pct + "%";
				barFill.classList.toggle("is-high", pct > 50);
				barFill.classList.toggle("is-mid",  pct > 25 && pct <= 50);
				barFill.classList.toggle("is-low",  pct <= 25);
				barLbl.textContent = `${state.current} / ${state.max} HP`;
				tempBadge.textContent = state.temp > 0 ? `💙 +${state.temp} temp HP` : "";
				dsSuccessPips.forEach((p, i) => { p.classList.toggle("is-filled", i < state.dsS); });
				dsFailurePips.forEach((p, i) => { p.classList.toggle("is-filled", i < state.dsF); });
				logEl.empty();
				(state.log ?? []).slice(0, 20).forEach((entry) => {
					const row = logEl.createDiv({ cls: "dndbi-hp-log-entry" });
					row.setText(entry);
				});
				saveState(state);
			};

			const addLog = (msg: string) => {
				const t = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
				state.log = state.log ?? []; state.log.unshift(`[${t}] ${msg}`);
				if (state.log.length > 20) state.log.length = 20;
			};

			const dmgRow = w.createDiv({ cls: "dndbi-hp-dmg-row" });
			const amtInput = dmgRow.createEl("input", {
				cls: "dndbi-hp-amt-input",
				attr: { type: "number", min: "0", value: "1" },
			});
			const getAmt = () => Math.max(0, parseInt(amtInput.value, 10) || 0);

			const dmgBtn = dmgRow.createEl("button", { cls: "dndbi-hp-dmg-btn" });
			dmgBtn.setText("⚔️ Damage");
			dmgBtn.addEventListener("click", () => {
				const n = getAmt(); const ft = Math.min(state.temp, n);
				state.temp -= ft; state.current = Math.max(0, state.current - (n - ft));
				addLog(`⚔️ −${n} dmg → ${state.current} HP`); render();
			});

			const healBtn = dmgRow.createEl("button", { cls: "dndbi-hp-heal-btn" });
			healBtn.setText("💚 Heal");
			healBtn.addEventListener("click", () => {
				const n = getAmt(); state.current = Math.min(state.max, state.current + n);
				addLog(`💚 +${n} heal → ${state.current} HP`); render();
			});

			const quickRow = w.createDiv({ cls: "dndbi-hp-quick-row" });
			const qBtn = (lbl: string, d: number) => {
				const b = quickRow.createEl("button", { cls: "dndbi-hp-quick-btn" });
				b.setText(lbl);
				b.addEventListener("click", () => {
					if (d < 0) { const ft = Math.min(state.temp,-d); state.temp-=ft; state.current=Math.max(0,state.current-(-d-ft)); addLog(`⚔️ ${d} → ${state.current} HP`); }
					else if (d === 0) { state.current=state.max; addLog(`✨ Full rest → ${state.max} HP`); }
					else { state.current=Math.min(state.max,state.current+d); addLog(`💚 +${d} → ${state.current} HP`); }
					render();
				});
			};
			qBtn("−10",-10); qBtn("−5",-5); qBtn("−1",-1); qBtn("Full",0); qBtn("+1",1); qBtn("+5",5); qBtn("+10",10);

			const tmpRow = w.createDiv({ cls: "dndbi-hp-tmp-row" });
			const tmpLbl = tmpRow.createSpan({ cls: "dndbi-hp-tmp-label" });
			tmpLbl.setText("Temp HP:");
			const tmpInput = tmpRow.createEl("input", {
				cls: "dndbi-hp-tmp-input",
				attr: { type: "number", min: "0", value: String(state.temp) },
			});
			const setTmpBtn = tmpRow.createEl("button", { cls: "dndbi-hp-tmp-set-btn" });
			setTmpBtn.setText("Set");
			setTmpBtn.addEventListener("click", () => {
				state.temp = Math.max(0, parseInt(tmpInput.value, 10) || 0);
				addLog(`💙 Temp HP set to ${state.temp}`); render();
			});
			const clrTmpBtn = tmpRow.createEl("button", { cls: "dndbi-hp-tmp-clr-btn" });
			clrTmpBtn.setText("Clear");
			clrTmpBtn.addEventListener("click", () => {
				state.temp=0; tmpInput.value="0"; addLog("💙 Temp HP cleared"); render();
			});

			const dsSection = w.createDiv({ cls: "dndbi-hp-ds-section" });
			const dsTitle = dsSection.createDiv({ cls: "dndbi-hp-ds-title" });
			dsTitle.setText("Death Saves");
			const dsRow = dsSection.createDiv({ cls: "dndbi-hp-ds-row" });

			const makePips = (
				flavour: "is-success" | "is-failure",
				pips: HTMLButtonElement[],
				get: () => number,
				set: (n: number) => void,
			) => {
				const grp = dsRow.createDiv({ cls: "dndbi-hp-ds-pip-group" });
				for (let i = 1; i <= 3; i++) {
					const p = grp.createEl("button", { cls: `dndbi-hp-ds-pip ${flavour}` });
					const idx = i;
					p.addEventListener("click", () => { set(get() >= idx ? idx - 1 : idx); render(); });
					pips.push(p);
				}
			};
			makePips("is-success", dsSuccessPips, () => state.dsS, (n) => { state.dsS = n; });
			makePips("is-failure", dsFailurePips, () => state.dsF, (n) => { state.dsF = n; });

			const dsReset = dsRow.createEl("button", { cls: "dndbi-hp-ds-reset-btn" });
			dsReset.setText("Reset");
			dsReset.addEventListener("click", () => {
				state.dsS=0; state.dsF=0; addLog("🔄 Death saves reset"); render();
			});

			const logSection = w.createDiv({ cls: "dndbi-hp-log-section" });
			const logHeader = logSection.createDiv({ cls: "dndbi-hp-log-header" });
			const logTitle = logHeader.createSpan({ cls: "dndbi-hp-log-title" });
			logTitle.setText("Change Log");
			const clrLog = logHeader.createEl("button", { cls: "dndbi-hp-log-clr-btn" });
			clrLog.setText("Clear");
			clrLog.addEventListener("click", () => { state.log=[]; render(); });
			const logEl = logSection.createDiv({ cls: "dndbi-hp-log-list" });

			render();
		});

		// ── Character Sheet Launcher Code Block Processor ───────────────────────
		this.registerMarkdownCodeBlockProcessor("dnd-sheet-launcher", (source: string, el: HTMLElement) => {
			const params: Record<string, string> = {};
			for (const line of source.split("\n")) {
				const parts = line.split(":");
				const k = parts[0] ?? "";
				const v = parts[1] ?? "";
				if (k && v) params[k.trim()] = v.trim();
			}
			const rawCharId = params["charId"];
			const charId = rawCharId && rawCharId !== "0" ? rawCharId : null;

			const row = el.createDiv({ cls: "dndbi-launcher-row" });

			const sheetBtn = row.createEl("button", { cls: "dndbi-sheet-btn" });
			sheetBtn.setText("⚔️ Open Interactive Character Sheet");
			sheetBtn.addEventListener("click", () => {
				if (!charId) {
					new Notice("This note has no D&D Beyond character ID.", 3000);
					return;
				}
				const cached = this.charCache.get(charId);
				if (!cached) {
					new Notice("Import the character first so the sheet has data to display.", 3000);
					return;
				}
				new FullCharacterSheetModal(this.app, this, cached.char, cached.stats, cached.pb, { ac: cached.ac, initiative: cached.initiative }).open();
			});

			const refreshBtn = row.createEl("button", { cls: "dndbi-refresh-btn" });
			refreshBtn.setText("🔄 Refresh from D&D Beyond");

			if (!charId) {
				refreshBtn.disabled = true;
				refreshBtn.title = "This note has no D&D Beyond character ID.";
			} else {
				refreshBtn.addEventListener("click", () => {
					const originalLabel = "🔄 Refresh from D&D Beyond";
					refreshBtn.setText("⏳ Refreshing…");
					refreshBtn.disabled = true;
					refreshBtn.classList.remove("dndbi-flash-success", "dndbi-flash-error");

					this.importCharacter(charId).then(() => {
						refreshBtn.setText("✅ Refreshed");
						refreshBtn.classList.add("dndbi-flash-success");
					}).catch((e: unknown) => {
						const msg = e instanceof Error ? e.message : String(e);
						new Notice(`❌ Refresh failed: ${msg}`, 4000);
						refreshBtn.setText("❌ Refresh failed");
						refreshBtn.classList.add("dndbi-flash-error");
						console.error("[DnD Beyond Importer]", e);
					}).finally(() => {
						window.setTimeout(() => {
							refreshBtn.setText(originalLabel);
							refreshBtn.classList.remove("dndbi-flash-success", "dndbi-flash-error");
							refreshBtn.disabled = false;
						}, 1600);
					});
				});
			}
		});
	}

	async loadSettings() {
		const loaded = (await this.loadData()) as Partial<DnDBeyondImporterSettings> | null;
		this.pluginSettings = Object.assign({}, DEFAULT_SETTINGS, loaded ?? {});
	}

	async saveSettings() {
		await this.saveData(this.pluginSettings);
	}

	// Fetches a character from D&D Beyond, builds/updates its Markdown note, and
	// refreshes charCache. Re-throws on failure (after showing a Notice) so callers
	// — e.g. the refresh button on the sheet launcher — can detect and react to it.
	async importCharacter(idOrUrl: string): Promise<void> {
		const id = extractCharacterId(idOrUrl);
		if (!id) {
			new Notice("Couldn't find a D&D Beyond character ID in that input.", 4000);
			throw new Error("Invalid D&D Beyond character URL or ID.");
		}

		let data: DdbApiResponse;
		try {
			// includeCustomItems=true adds hand-written inventory entries (customItems).
			const resp = await requestUrl({
				url: `https://character-service.dndbeyond.com/character/v5/character/${id}?includeCustomItems=true`,
				headers: { Accept: "application/json" },
			});
			data = resp.json as DdbApiResponse;
		} catch (e) {
			const msg = e instanceof Error ? e.message : String(e);
			new Notice(`❌ Couldn't fetch character ${id}. Make sure the sheet is set to Public on D&D Beyond.`, 5000);
			throw new Error(`Failed to fetch D&D Beyond character ${id}: ${msg}`);
		}

		const char = data?.data;
		if (!char) {
			new Notice("❌ Unexpected response from D&D Beyond. Is the character set to Public?", 5000);
			throw new Error("Unexpected D&D Beyond API response structure.");
		}

		let markdown: string;
		try {
			markdown = buildMarkdown(data, this.pluginSettings);
		} catch (e) {
			const msg = e instanceof Error ? e.message : String(e);
			new Notice(`❌ Failed to build character note: ${msg}`, 5000);
			throw e;
		}

		const folder = (this.pluginSettings.outputFolder || "Characters").trim();
		if (folder && !this.app.vault.getAbstractFileByPath(folder)) {
			try {
				await this.app.vault.createFolder(folder);
			} catch {
				/* folder already exists (race with another note); safe to ignore */
			}
		}

		const safeName = (char.name ?? `Character ${id}`).replace(/[\\/:*?"<>|]/g, "-").trim();
		const defaultPath = normalizePath(`${folder}/${safeName}.md`);

		// Re-import support: match on dndbeyond_id in front matter, not file name,
		// so renaming the note doesn't break future refreshes.
		const existing: TFile | undefined = this.app.vault.getMarkdownFiles().find(
			(f: TFile) => {
				const fm: Record<string, unknown> | undefined =
					this.app.metadataCache.getFileCache(f)?.frontmatter;
				return fm?.["dndbeyond_id"] === char.id;
			}
		);

		try {
			if (existing) {
				await this.app.vault.modify(existing, markdown);
			} else {
				let targetPath = defaultPath;
				let suffix = 2;
				while (this.app.vault.getAbstractFileByPath(targetPath)) {
					targetPath = normalizePath(`${folder}/${safeName} (${suffix}).md`);
					suffix++;
				}
				await this.app.vault.create(targetPath, markdown);
			}
		} catch (e) {
			const msg = e instanceof Error ? e.message : String(e);
			new Notice(`❌ Failed to write character note: ${msg}`, 5000);
			throw e;
		}

		const rawStats = computeRawStats(char);
		const derived = computeDerived(char, rawStats);
		this.charCache.set(String(char.id), {
			char,
			stats: rawStats,
			pb: profBonus(calcLevel(char.classes ?? [])),
			ac: derived.ac,
			initiative: derived.initiative,
		});

		new Notice(`✅ Imported ${char.name ?? "character"}.`, 3000);
	}
}
