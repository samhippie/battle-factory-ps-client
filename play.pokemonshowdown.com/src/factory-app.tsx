/**
 * Battle Factory app
 *
 * A single-player Battle Factory that runs entirely in the browser: the simulator, the trainer AI and
 * the challenge rules run in a web worker (js/factory-worker.js, built from
 * ../pokemon-showdown/factory/worker.ts), and this page renders the screens and the battle, using the
 * client's battle engine. Progress is kept in localStorage.
 *
 * The battle controls are adapted from panel-battle.tsx.
 *
 * @license AGPLv3
 */

import { Battle, type ServerPokemon, type Pokemon } from './battle';
import { BattleScene } from './battle-animations';
import {
	BattleChoiceBuilder, type BattleMoveRequest, type BattleRequest, type BattleRequestActivePokemon,
	type BattleSwitchRequest,
} from './battle-choices';
import { Dex, toID } from './battle-dex';
import { BattleLog } from './battle-log';
import { BattleSound } from './battle-sound';
import { BattleTextParser } from './battle-text-parser';
import { ModifiableValue } from './battle-tooltips';
import preact from '../js/lib/preact';

/*********************************************************
 * The worker protocol (see ../pokemon-showdown/factory/worker.ts)
 *********************************************************/

type FactoryMode = 'singles' | 'doubles';
type FactorySymbol = 'silver' | 'gold';

interface FactorySet {
	name: string;
	species: string;
	item: string;
	ability: string;
	moves: string[];
	nature: string;
	gender: string;
	evs: { [stat: string]: number };
	ivs: { [stat: string]: number };
	level: number;
	teraType: string;
	shiny?: boolean;
}

interface FactoryTrainer {
	name: string;
	avatar: string;
	isHead: boolean;
	tier: string;
	difficulty: number;
	team: FactorySet[];
}

interface FactoryRun {
	mode: FactoryMode;
	phase: 'rent' | 'prep' | 'battle' | 'swap' | 'over';
	wins: number;
	rentals: FactorySet[];
	picks: number[];
	team: FactorySet[];
	trainer: FactoryTrainer | null;
	defeated: FactoryTrainer | null;
	swapOut: number | null;
	swaps: number;
	notice: string;
	symbolEarned: FactorySymbol | null;
	lostTo: string | null;
	startedAt: number;
}

interface FactoryRecord {
	best: number;
	runs: number;
	lastRun: number;
	symbols: FactorySymbol[];
}

interface FactorySave {
	version: 1;
	run: FactoryRun | null;
	records: { [mode in FactoryMode]: FactoryRecord };
}

interface FactoryRunInfo {
	modeName: string;
	round: number;
	tierLabel: string;
	battleInRound: number;
	battlesPerRound: number;
	teamSize: number;
	leads: number;
}

interface FactoryBattleSetup {
	mode: FactoryMode;
	formatid: string;
	battleNumber: number;
	team: FactorySet[];
	trainer: FactoryTrainer;
}

interface FactoryPlayer {
	name: string;
	avatar: string;
}

type FactoryAction =
	'start' | 'toggleRental' | 'confirmTeam' | 'startBattle' | 'selectSwapOut' | 'takeFromDefeated' |
	'keepTeam' | 'abandon';

type FactoryRequest =
	{ type: 'init', save: unknown, player: FactoryPlayer } |
	{ type: 'setPlayer', player: FactoryPlayer } |
	{ type: 'action', action: FactoryAction, args: (number | string | null)[] } |
	{ type: 'choose', choice: string } |
	{ type: 'forfeit' };

type FactoryResponse =
	{ type: 'state', save: FactorySave, info?: FactoryRunInfo, trainerStyle?: string, error?: string } |
	{ type: 'battleStart', setup: FactoryBattleSetup, playerName: string } |
	{ type: 'battle', chunk: string } |
	{ type: 'battleEnd', won: boolean } |
	{ type: 'log', message: string };

/*********************************************************
 * Storage
 *********************************************************/

const SAVE_KEY = 'battleFactory.save';
const PLAYER_KEY = 'battleFactory.player';
const MUTE_KEY = 'battleFactory.mute';

/** Avatars the player can choose from */
const PLAYER_AVATARS = [
	'lucas', 'dawn', 'hilbert', 'hilda', 'nate', 'rosa', 'calem', 'serena', 'elio', 'selene', 'victor', 'gloria',
	'florian-s', 'juliana-s',
];

function readStorage<T>(key: string, fallback: T): T {
	try {
		const value = localStorage.getItem(key);
		return value ? JSON.parse(value) : fallback;
	} catch {
		return fallback;
	}
}

function writeStorage(key: string, value: unknown) {
	try {
		localStorage.setItem(key, JSON.stringify(value));
	} catch {}
}

/*********************************************************
 * Small pieces
 *********************************************************/

function TypeIcon(props: { type: string }) {
	const type = props.type || '???';
	return <img
		src={`${Dex.resourcePrefix}sprites/types/${encodeURIComponent(type)}.png`} alt={type} title={type}
		width="32" height="14" class="pixelated factory-typeicon"
	/>;
}

function PokemonIcon(props: { pokemon: string | Pokemon | ServerPokemon | null }) {
	return <span class="picon" style={Dex.getPokemonIcon(props.pokemon as any)} />;
}

const STAT_NAMES: { [stat: string]: string } = { hp: 'HP', atk: 'Atk', def: 'Def', spa: 'SpA', spd: 'SpD', spe: 'Spe' };

function statLine(set: FactorySet) {
	const evs = Object.entries(set.evs || {}).filter(([, value]) => value)
		.map(([stat, value]) => `${value} ${STAT_NAMES[stat]}`).join(' / ');
	return `${set.nature || 'Hardy'}${evs ? ` · ${evs}` : ''}`;
}

function baseSpeciesID(set: FactorySet) {
	return toID(Dex.species.get(set.species).baseSpecies);
}

function SetCard(props: {
	set: FactorySet, selected?: boolean, dim?: boolean, badge?: string, children?: preact.ComponentChildren,
}) {
	const { set } = props;
	const species = Dex.species.get(set.species);
	const sprite = Dex.getSpriteData(species.name, true, { gen: 9, shiny: set.shiny });
	const item = Dex.items.get(set.item);
	const ability = Dex.abilities.get(set.ability);
	return <div class={`factory-set${props.selected ? ' selected' : ''}${props.dim ? ' dim' : ''}`}>
		<div class="factory-set-sprite"><img src={sprite.url} alt="" /></div>
		<strong class="factory-set-name">{species.name}</strong>
		{set.shiny && <small class="factory-shiny" title="Shiny"> &#9733;</small>}
		{props.badge && <small class="factory-badge"> {props.badge}</small>}
		<div>{species.types.map(type => <TypeIcon type={type} />)}</div>
		<div class="factory-set-line">
			<span class="itemicon" style={Dex.getItemIcon(item)} /> {item.name || 'No item'}
		</div>
		<div class="factory-set-line" title={ability.shortDesc || ability.desc || ''}>
			{ability.name || set.ability} &middot; Tera <TypeIcon type={set.teraType} />
		</div>
		<ul class="factory-moves">
			{set.moves.map(moveName => {
				const move = Dex.moves.get(moveName);
				return <li title={move.shortDesc || move.desc || ''}>
					<TypeIcon type={move.type} /> {move.name}
					{move.category !== 'Status' && <small class="factory-bp"> {move.basePower || '—'}</small>}
				</li>;
			})}
		</ul>
		<small class="factory-stats">{statLine(set)}</small>
		{props.children && <div class="factory-set-buttons">{props.children}</div>}
	</div>;
}

function Symbols(props: { symbols: FactorySymbol[] }) {
	return <>{props.symbols.map(symbol => (
		<span class={`factory-symbol ${symbol}`} title={`${symbol === 'gold' ? 'Gold' : 'Silver'} Symbol`}>&#9670;</span>
	))}</>;
}

/** The battle view's size: the battle engine draws at 640x360, plus a 1px border */
const BATTLE_WIDTH = 642;

/**
 * The battle's DOM belongs to the battle engine, so Preact must never re-render it. On narrow screens
 * the view is scaled down (with a transform, so the engine still sees 640x360) to fit the width.
 */
class BattleFrame extends preact.Component<{ onMount: (frame: HTMLElement) => void }> {
	resizeObserver: ResizeObserver | null = null;
	override shouldComponentUpdate() {
		return false;
	}
	override componentDidMount() {
		const view = this.base!.querySelector<HTMLElement>('.factory-battle-view')!;
		const fit = () => {
			const scale = Math.min(1, view.clientWidth / BATTLE_WIDTH);
			view.style.setProperty('--battle-scale', `${scale}`);
		};
		fit();
		this.resizeObserver = new ResizeObserver(fit);
		this.resizeObserver.observe(view);
		this.props.onMount(this.base!);
	}
	override componentWillUnmount() {
		this.resizeObserver?.disconnect();
	}
	override render() {
		return <div class="factory-battle-frame">
			<div class="factory-battle-view"><div class="battle"></div></div>
			<div class="battle-log"></div>
		</div>;
	}
}

/*********************************************************
 * The app
 *********************************************************/

class FactoryApp extends preact.Component {
	worker: Worker;
	player: FactoryPlayer = readStorage(PLAYER_KEY, { name: '', avatar: 'lucas' });
	muted: boolean = readStorage(MUTE_KEY, false);

	save: FactorySave | null = null;
	info: FactoryRunInfo | null = null;
	trainerStyle = '';
	error = '';
	/** set while the worker is answering an action, so buttons can't be double-clicked */
	busy = false;

	// battle state; `battleSetup` stays set after the battle ends, until the player continues
	battleSetup: FactoryBattleSetup | null = null;
	battle: Battle | null = null;
	pendingChunks: string[] = [];
	request: BattleRequest | null = null;
	choices: BattleChoiceBuilder | null = null;
	battleResult: boolean | null = null;
	battleError = '';
	battleCount = 0;

	constructor() {
		super();
		const workerURL = document.getElementById('factory-worker')?.getAttribute('href') || 'js/factory-worker.js';
		this.worker = new Worker(workerURL);
		this.worker.onmessage = event => this.receive(event.data);
		this.worker.onerror = event => {
			this.error = `The battle engine crashed: ${event.message}. Reload the page to continue.`;
			this.forceUpdate();
		};
		BattleSound.setMute(this.muted);
		this.send({ type: 'init', save: readStorage(SAVE_KEY, null), player: this.playerForBattle() });
	}

	send(request: FactoryRequest) {
		this.worker.postMessage(request);
	}

	action(action: FactoryAction, ...args: (number | string | null)[]) {
		if (this.busy) return;
		this.busy = true;
		this.error = '';
		this.send({ type: 'action', action, args });
	}

	playerForBattle(): FactoryPlayer {
		return { name: this.player.name.trim() || 'Player', avatar: this.player.avatar };
	}

	setPlayer(player: FactoryPlayer) {
		this.player = player;
		writeStorage(PLAYER_KEY, player);
		this.send({ type: 'setPlayer', player: this.playerForBattle() });
		this.forceUpdate();
	}

	toggleMute = () => {
		this.muted = !this.muted;
		writeStorage(MUTE_KEY, this.muted);
		BattleSound.setMute(this.muted);
		this.forceUpdate();
	};

	receive(response: FactoryResponse) {
		switch (response.type) {
		case 'state':
			this.busy = false;
			this.save = response.save;
			this.info = response.info || null;
			this.trainerStyle = response.trainerStyle || '';
			this.error = response.error || '';
			writeStorage(SAVE_KEY, response.save);
			break;
		case 'battleStart':
			this.battleSetup = response.setup;
			this.battle = null;
			this.pendingChunks = [];
			this.request = null;
			this.choices = null;
			this.battleResult = null;
			this.battleError = '';
			this.battleCount++;
			break;
		case 'battle':
			if (!this.battle) {
				this.pendingChunks.push(response.chunk);
				return;
			}
			this.receiveBattleChunk(response.chunk);
			return;
		case 'battleEnd':
			this.battleResult = response.won;
			this.request = null;
			this.choices = null;
			break;
		case 'log':
			console.warn(`[Battle Factory] ${response.message}`);
			return;
		}
		this.forceUpdate();
	}

	/*********************************************************
	 * Battle
	 *********************************************************/

	attachBattle = (frame: HTMLElement) => {
		const setup = this.battleSetup!;
		const battle = new Battle({
			id: `battle-factory-${setup.battleNumber}` as any,
			$frame: $(frame).find('.battle'),
			$logFrame: $(frame).find('.battle-log'),
		});
		battle.setMute(this.muted);
		const scene = battle.scene as BattleScene;
		scene.tooltips.listen(frame.parentElement!);
		battle.subscribe(() => this.forceUpdate());
		this.battle = battle;
		const chunks = this.pendingChunks;
		this.pendingChunks = [];
		for (const chunk of chunks) this.receiveBattleChunk(chunk);
		this.forceUpdate();
	};

	receiveBattleChunk(chunk: string) {
		const battle = this.battle!;
		const lines: string[] = [];
		let request: BattleRequest | null = null;
		for (const line of chunk.split('\n')) {
			if (!line) continue;
			if (line.startsWith('|request|')) {
				const json = line.slice(9);
				if (json) request = JSON.parse(json);
			} else if (line.startsWith('|error|')) {
				this.battleError = line.slice(7).replace(/^\[[A-Za-z ]+\] /, '');
				if (this.request) this.choices = new BattleChoiceBuilder(this.request);
			} else {
				lines.push(line);
			}
		}
		if (lines.length) battle.addBatch(lines);
		// after the log, since requests can depend on battle state
		if (request) this.receiveRequest(request);
		this.forceUpdate();
	}

	receiveRequest(request: BattleRequest) {
		const battle = this.battle!;
		BattleChoiceBuilder.fixRequest(request, battle);
		if (request.side) {
			battle.myPokemon = request.side.pokemon;
			battle.setViewpoint(request.side.id);
		}
		this.request = request;
		this.choices = new BattleChoiceBuilder(request);
		this.battleError = '';
	}

	/** Add a choice, like `move 1`, `move 2 +1`, `switch 3`; sends the decision once it's complete */
	choose(choice: string) {
		const choices = this.choices;
		if (!choices || !this.request) return;
		const error = choices.addChoices(choice);
		if (error) {
			this.battleError = error;
		} else {
			this.battleError = '';
			if (choices.isDone()) this.send({ type: 'choose', choice: choices.toString() });
		}
		this.forceUpdate();
	}

	/** Undo the last choice (or all of them) */
	cancelChoice(all = false) {
		const choices = this.choices;
		if (!choices || !this.request) return;
		if (choices.isDone() || choices.isEmpty()) this.send({ type: 'choose', choice: 'undo' });
		this.choices = all ? new BattleChoiceBuilder(this.request) : choices.previous();
		this.battleError = '';
		this.forceUpdate();
	}

	forfeit = () => {
		if (!confirm(`Forfeit this battle? It ends your challenge.`)) return;
		this.send({ type: 'forfeit' });
	};

	closeBattle = () => {
		this.battle?.destroy();
		this.battle = null;
		this.battleSetup = null;
		this.request = null;
		this.choices = null;
		this.battleResult = null;
		this.forceUpdate();
	};

	skipAnimation = () => {
		this.battle?.seekTurn(Infinity);
	};

	toggleBoostedMove = (e: Event) => {
		const checkbox = e.currentTarget as HTMLInputElement;
		const choices = this.choices;
		if (!choices) return;
		if (checkbox.name === 'tera') choices.current.tera = checkbox.checked;
		this.forceUpdate();
	};

	override componentWillUnmount() {
		this.worker.terminate();
		this.battle?.destroy();
	}

	/*********************************************************
	 * Battle controls (adapted from panel-battle.tsx)
	 *********************************************************/

	uiText(id: string, values?: { [placeholder: string]: string | undefined }) {
		return <span dangerouslySetInnerHTML={{ __html: BattleLog.parseLogMessage(BattleTextParser.ui(id, values))[0] }} />;
	}

	renderMoveButton(props: {
		name: string, choice: string, type: string, tags: string, tooltip: string,
		moveData: { pp?: number, maxpp?: number, disabled?: boolean },
	}) {
		const pp = props.moveData.maxpp ? `${props.moveData.pp!}/${props.moveData.maxpp}` : '—';
		return <button
			class={`movebutton has-tooltip ${props.moveData.disabled ? 'disabled' : `type-${props.type}`}`}
			data-tooltip={props.tooltip} aria-disabled={props.moveData.disabled}
			onClick={() => !props.moveData.disabled && this.choose(props.choice)}
		>
			{props.name}<br />
			<small class="type">{props.type} <span class="effectiveness-icon">{props.tags}</span></small> {}
			<small class="pp">{pp}</small>&nbsp;
		</button>;
	}

	renderPokemonButton(props: {
		pokemon: Pokemon | ServerPokemon | null, choice: string, disabled?: boolean | 'fade', tooltip: string,
		noHPBar?: boolean,
	}) {
		const { pokemon } = props;
		const onClick = () => !props.disabled && props.choice && this.choose(props.choice);
		const className = `${props.disabled ? 'disabled ' : ''}has-tooltip`;
		const style = props.disabled === 'fade' ? 'opacity: 0.5' : '';
		if (!pokemon) {
			return <button
				class={className} aria-disabled={!!props.disabled} style={style} data-tooltip={props.tooltip}
				onClick={onClick}
			>(empty slot)</button>;
		}
		let hpColorClass;
		switch (BattleScene.getHPColor(pokemon as any)) {
		case 'y': hpColorClass = 'hpbar hpbar-yellow'; break;
		case 'r': hpColorClass = 'hpbar hpbar-red'; break;
		default: hpColorClass = 'hpbar'; break;
		}
		return <button
			class={className} aria-disabled={!!props.disabled} style={style} data-tooltip={props.tooltip}
			onClick={onClick}
		>
			<PokemonIcon pokemon={pokemon} />
			{pokemon.name}
			{!props.noHPBar && !pokemon.fainted && <span class={hpColorClass}>
				<span style={{ width: Math.round(pokemon.hp * 92 / pokemon.maxhp) || 1 }}></span>
			</span>}
			{!props.noHPBar && pokemon.status && <span class={`status ${pokemon.status}`}></span>}
		</button>;
	}

	renderMoveMenu(request: BattleMoveRequest, choices: BattleChoiceBuilder) {
		const active = choices.currentMoveRequest()!;
		const canTerastallize = choices.alreadyTera ? null : active.canTerastallize;
		return <div class="movemenu">
			{active.maybeDisabled && <p><em class="movewarning">{this.uiText('mightBeDisabled')}</em></p>}
			{active.maybeLocked && <p><em class="movewarning">{this.uiText('mightBeLocked')}</em></p>}
			{this.renderMoves(active, choices)}
			<div class="megaevo-box">
				{canTerastallize && <label class={`megaevo${choices.current.tera ? ' cur' : ''}`}>
					<input type="checkbox" name="tera" checked={choices.current.tera} onChange={this.toggleBoostedMove} /> {}
					Terastallize <TypeIcon type={canTerastallize} />
				</label>}
			</div>
		</div>;
	}

	renderMoves(active: BattleRequestActivePokemon, choices: BattleChoiceBuilder) {
		const battle = this.battle!;
		const pokemonIndex = choices.index();
		const serverPokemon = choices.request.side!.pokemon[pokemonIndex];
		const valueTracker = new ModifiableValue(battle, battle.nearSide.active[pokemonIndex]!, serverPokemon);
		const tooltips = (battle.scene as BattleScene).tooltips;
		const special = choices.moveSpecial(choices.current);
		return active.moves.map((moveData, i) => {
			const move = battle.dex.moves.get(moveData.name);
			const [moveType, tags] = tooltips.getMoveTypeText(move, valueTracker);
			return this.renderMoveButton({
				name: move.name,
				choice: `move ${i + 1}${special}`,
				type: moveType,
				tags,
				tooltip: `move|${moveData.name}|${pokemonIndex}`,
				moveData,
			});
		});
	}

	renderMoveTargetControls(choices: BattleChoiceBuilder) {
		const battle = this.battle!;
		const moveTarget = choices.currentMove()?.target;
		const moveChoice = choices.stringChoice(choices.current);
		const userSlot = choices.index() + Math.floor(battle.mySide.n / 2) * battle.pokemonControlled;
		const userSlotCross = battle.farSide.active.length - 1 - userSlot;

		return <>
			{battle.farSide.active.map((pokemon, i) => {
				let disabled = false;
				if (moveTarget === 'adjacentAlly' || moveTarget === 'adjacentAllyOrSelf') {
					disabled = true;
				} else if (moveTarget === 'normal' || moveTarget === 'adjacentFoe') {
					if (Math.abs(userSlotCross - i) > 1) disabled = true;
				}
				if (pokemon?.fainted) pokemon = null;
				return this.renderPokemonButton({
					pokemon,
					choice: disabled ? '' : `${moveChoice} +${i + 1}`,
					disabled: disabled && 'fade',
					tooltip: `activepokemon|1|${i}`,
				});
			}).reverse()}
			<div style={{ clear: 'left' }}></div>
			{battle.nearSide.active.map((pokemon, i) => {
				let disabled = false;
				if (moveTarget === 'adjacentFoe') {
					disabled = true;
				} else if (moveTarget === 'normal' || moveTarget === 'adjacentAlly' || moveTarget === 'adjacentAllyOrSelf') {
					if (Math.abs(userSlot - i) > 1) disabled = true;
				}
				if (moveTarget !== 'adjacentAllyOrSelf' && userSlot === i) disabled = true;
				if (pokemon?.fainted) pokemon = null;
				return this.renderPokemonButton({
					pokemon,
					choice: disabled ? '' : `${moveChoice} -${i + 1}`,
					disabled: disabled && 'fade',
					tooltip: `activepokemon|0|${i}`,
				});
			})}
		</>;
	}

	renderSwitchMenu(
		request: BattleMoveRequest | BattleSwitchRequest, choices: BattleChoiceBuilder, ignoreTrapping = false
	) {
		const numActive = choices.requestLength();
		const maybeTrapped = !ignoreTrapping && choices.currentMoveRequest()?.maybeTrapped;
		const trapped = !ignoreTrapping && !maybeTrapped && choices.currentMoveRequest()?.trapped;
		return <div class="switchmenu">
			{maybeTrapped && <em class="movewarning">{this.uiText('mightBeTrapped')}<br /></em>}
			{trapped && <em class="movewarning">{this.uiText('cantSwitchTrapped')}<br /></em>}
			{request.side.pokemon.map((serverPokemon, i) => {
				const cantSwitch = trapped || i < numActive || choices.alreadySwitchingIn.includes(i + 1) ||
					serverPokemon.fainted;
				return this.renderPokemonButton({
					pokemon: serverPokemon,
					choice: `switch ${i + 1}`,
					disabled: cantSwitch,
					tooltip: `switchpokemon|${i}`,
				});
			})}
		</div>;
	}

	renderTeamList() {
		const request = this.request;
		if (!request?.side) return null;
		return <div class="switchcontrols">
			<h3 class="switchselect">Team</h3>
			<div class="switchmenu">
				{request.side.pokemon.map((serverPokemon, i) => this.renderPokemonButton({
					pokemon: serverPokemon, choice: '', disabled: true, tooltip: `switchpokemon|${i}`,
				}))}
			</div>
		</div>;
	}

	/** What's been chosen so far this turn, with a Back button */
	renderChosen(request: BattleRequest, choices: BattleChoiceBuilder) {
		if (choices.isEmpty() || (request.requestType !== 'move' && request.requestType !== 'switch')) return null;
		const battle = this.battle!;
		const buf: preact.ComponentChild[] = [];
		if (!choices.isDone() || choices.choices.length > 1) {
			buf.push(<button class="button" onClick={() => this.cancelChoice()}>
				<i class="fa fa-chevron-left" aria-hidden></i> Back
			</button>, ' ');
		}
		for (let i = 0; i < choices.choices.length; i++) {
			const choiceString = choices.choices[i];
			if (choiceString === 'pass') continue;
			let choice;
			try {
				choice = choices.parseChoice(choiceString, i);
			} catch (err: any) {
				buf.push(<span class="message-error">{err.message}</span>);
			}
			if (!choice) continue;
			const pokemon = request.side.pokemon[i];
			if (choice.choiceType === 'move') {
				const active = request.requestType === 'move' ? request.active[i] : null;
				const actions = choice.tera ?
					BattleTextParser.ui('actionTerastallize', { TYPE: active?.canTerastallize || '???' }) : '';
				let target = '';
				if (choice.targetLoc > 0) {
					const targetPokemon = battle.farSide.active[choice.targetLoc - 1];
					target = targetPokemon ?
						BattleTextParser.ui('atTarget', { TARGET: targetPokemon.name }) :
						BattleTextParser.ui('atSlot', { NUMBER: `${choice.targetLoc}` });
				} else if (choice.targetLoc < 0) {
					const targetPokemon = battle.nearSide.active[-choice.targetLoc - 1];
					target = targetPokemon ?
						BattleTextParser.ui('atAllyTarget', { TARGET: targetPokemon.name }) :
						BattleTextParser.ui('atAllySlot', { NUMBER: `${choice.targetLoc}` });
				}
				buf.push(this.uiText('willUseMove', {
					POKEMON: pokemon.name, ACTIONS: actions, MOVE: choices.currentMove(choice, i)?.name || '???', AT: target,
				}));
			} else if (choice.choiceType === 'switch') {
				const target = request.side.pokemon[choice.targetPokemon - 1];
				buf.push(this.uiText('willSwitch', { POKEMON: pokemon.name, TARGET: target.name }));
			}
			buf.push(<br />);
		}
		return buf;
	}

	renderBattleControls() {
		const battle = this.battle;
		if (!battle) return null;
		const result = this.battleResult;

		if (battle.ended || result !== null) {
			if (!battle.atQueueEnd) {
				return <div class="whatdo">
					<button class="button" onClick={this.skipAnimation}>
						<i class="fa fa-fast-forward" aria-hidden></i> Skip animation
					</button>
				</div>;
			}
			const run = this.save?.run;
			let next = 'Continue';
			if (run?.phase === 'over') next = 'See results';
			else if (run?.phase === 'rent') next = 'Choose new rentals';
			else if (run?.phase === 'swap') next = 'Trade Pokémon';
			return <div class="whatdo factory-battle-result">
				<p>{result ? <strong>You won!</strong> : <strong>You lost.</strong>}</p>
				<button class="button factory-primary" onClick={this.closeBattle} disabled={result === null}>
					{next} <i class="fa fa-chevron-right" aria-hidden></i>
				</button>
			</div>;
		}

		const request = this.request;
		const choices = this.choices;
		if (!battle.atQueueEnd) {
			return <div class="whatdo">
				<button class="button" onClick={this.skipAnimation}>
					<i class="fa fa-fast-forward" aria-hidden></i> Skip animation
				</button>
			</div>;
		}
		if (!request || !choices) return <div class="whatdo"><em>Waiting for the battle to start&hellip;</em></div>;
		const error = this.battleError && <p class="message-error">{this.battleError}</p>;

		if (request.requestType === 'wait' || choices.isDone()) {
			return <>
				<div class="whatdo">
					{error}
					{request.requestType !== 'wait' && this.renderChosen(request, choices)}
					<em>{this.uiText('waitingOpponent')}</em> {}
					{request.requestType !== 'wait' && !choices.noCancel &&
						<button class="button" onClick={() => this.cancelChoice(true)}>Cancel</button>}
				</div>
				{this.renderTeamList()}
			</>;
		}

		if (request.requestType === 'move') {
			const index = choices.index();
			const pokemon = request.side.pokemon[index];
			if (choices.current.move) {
				const moveName = choices.currentMove()?.name;
				return <>
					<div class="whatdo">
						{error}
						{this.renderChosen(request, choices)}
						{this.uiText('moveTarget', { POKEMON: pokemon.name, MOVE: moveName })}
					</div>
					<div class="switchcontrols">
						<div class="switchmenu">{this.renderMoveTargetControls(choices)}</div>
					</div>
				</>;
			}
			return <>
				<div class="whatdo">
					{error}
					{this.renderChosen(request, choices)}
					{this.uiText('whatDo', { POKEMON: pokemon.name })}
				</div>
				<div class="movecontrols">
					<h3 class="moveselect">Attack</h3>
					{this.renderMoveMenu(request, choices)}
				</div>
				<div class="switchcontrols">
					<h3 class="switchselect">Switch</h3>
					{this.renderSwitchMenu(request, choices)}
				</div>
			</>;
		}

		if (request.requestType === 'switch') {
			const pokemon = request.side.pokemon[choices.index()];
			return <>
				<div class="whatdo">
					{error}
					{this.renderChosen(request, choices)}
					{this.uiText('replaceWho', { POKEMON: pokemon.name })}
				</div>
				<div class="switchcontrols">
					<h3 class="switchselect">Switch</h3>
					{this.renderSwitchMenu(request, choices, true)}
				</div>
			</>;
		}

		// team preview isn't used by the factory's formats, but don't leave the player stuck
		return <div class="whatdo">
			<button class="button" onClick={() => this.choose('default')}>Continue</button>
		</div>;
	}

	/*********************************************************
	 * Screens
	 *********************************************************/

	renderHeader() {
		const run = this.save?.run;
		const info = this.info;
		const inRun = run && run.phase !== 'over' && info;
		return <header class="factory-header">
			<h1>Battle Factory</h1>
			{inRun && <span class="factory-status">
				{info.modeName} &middot; Round <strong>{info.round}</strong> ({info.tierLabel}) &middot; {}
				Battle <strong>{info.battleInRound}</strong> of {info.battlesPerRound} &middot; {}
				Win streak: <strong>{run.wins}</strong>
			</span>}
			<span class="factory-header-buttons">
				<button class="button" onClick={this.toggleMute} title={this.muted ? 'Sound is off' : 'Sound is on'}>
					<i class={`fa ${this.muted ? 'fa-volume-off' : 'fa-volume-up'}`} aria-hidden></i> {}
					{this.muted ? 'Sound off' : 'Sound on'}
				</button>
			</span>
		</header>;
	}

	renderNotice(run: FactoryRun | null | undefined) {
		const notice = run?.notice;
		return <>
			{this.error && <div class="factory-notice factory-error">{this.error}</div>}
			{notice && <div class={`factory-notice${run.symbolEarned ? ` factory-symbol-earned ${run.symbolEarned}` : ''}`}>
				{run.symbolEarned && <span class={`factory-symbol ${run.symbolEarned}`}>&#9670;</span>} {notice}
			</div>}
		</>;
	}

	renderStart() {
		const save = this.save!;
		const run = save.run;
		const player = this.player;
		return <div class="factory-screen">
			{this.renderNotice(null)}
			{run?.phase === 'over' && <div class="factory-infobox">
				<h3>Your challenge is over</h3>
				<p>
					{run.lostTo ? <>You were defeated by <strong>{run.lostTo}</strong></> : <>You gave up</>} {}
					with a streak of <strong>{run.wins}</strong> win{run.wins === 1 ? '' : 's'}.
				</p>
				{run.team.length > 0 && <p>Final team: {run.team.map(set => <PokemonIcon pokemon={set.species} />)}</p>}
			</div>}
			<p>
				Rent Pokémon and see how many trainers you can beat in a row. Every 7 wins, you rent a fresh team from
				a stronger pool. After each win you may trade one of your Pokémon for one of your opponent's.
				The Factory Head waits at battles 21 and 42. One loss ends the challenge.
			</p>
			<p class="factory-start-buttons">
				<button class="button factory-primary" onClick={() => this.action('start', 'singles')}>
					Singles challenge
				</button> <small>single battles with 3 rental Pokémon</small><br />
				<button class="button factory-primary" onClick={() => this.action('start', 'doubles')}>
					Doubles challenge
				</button> <small>double battles with 3 rental Pokémon: two lead, one waits in the back</small>
			</p>
			<h3>Records</h3>
			<table class="factory-records">
				<tr><th></th><th>Best streak</th><th>Challenges</th><th>Symbols</th></tr>
				{(['singles', 'doubles'] as const).map(mode => {
					const record = save.records[mode];
					return <tr>
						<td>{mode === 'singles' ? 'Singles' : 'Doubles'}</td>
						<td>{record.best}</td>
						<td>{record.runs}</td>
						<td><Symbols symbols={record.symbols} /></td>
					</tr>;
				})}
			</table>
			<h3>You</h3>
			<p>
				<label>Name: <input
					class="textbox" type="text" maxLength={18} value={player.name} placeholder="Player"
					onInput={e => this.setPlayer({ ...player, name: (e.currentTarget as HTMLInputElement).value })}
				/></label>
			</p>
			<div class="factory-avatars">
				{PLAYER_AVATARS.map(avatar => (
					<button
						class={`factory-avatar${avatar === player.avatar ? ' cur' : ''}`} title={avatar}
						onClick={() => this.setPlayer({ ...player, avatar })}
					><img src={Dex.resolveAvatar(avatar)} alt={avatar} width="80" height="80" /></button>
				))}
			</div>
		</div>;
	}

	renderRent(run: FactoryRun, info: FactoryRunInfo) {
		const { teamSize, leads } = info;
		return <div class="factory-screen">
			{this.renderNotice(run)}
			<p>
				Choose <strong>{teamSize}</strong> rental Pokémon. They battle in the order you pick them, so the
				first {leads === 1 ? 'one leads' : 'two lead'}. The order can't be changed later.
			</p>
			<div class="factory-sets">
				{run.rentals.map((set, i) => {
					const pickIndex = run.picks.indexOf(i);
					const picked = pickIndex >= 0;
					return <SetCard set={set} selected={picked} badge={picked ? `#${pickIndex + 1}` : ''}>
						{picked ?
							<button class="button" onClick={() => this.action('toggleRental', i)}>Return</button> :
							<button
								class="button" disabled={run.picks.length >= teamSize}
								onClick={() => this.action('toggleRental', i)}
							>Rent</button>}
					</SetCard>;
				})}
			</div>
			<p>
				<button
					class="button factory-primary" disabled={run.picks.length !== teamSize}
					onClick={() => this.action('confirmTeam')}
				>
					Confirm team ({run.picks.length}/{teamSize})
				</button>
			</p>
		</div>;
	}

	/** The next opponent, with the attendant's hints about their team */
	renderOpponent(trainer: FactoryTrainer) {
		return <div class={`factory-infobox factory-opponent${trainer.isHead ? ' head' : ''}`}>
			<img src={Dex.resolveAvatar(trainer.avatar)} alt="" width="80" height="80" />
			<div>
				{trainer.isHead ?
					<strong class="factory-head">
						The Factory Head, {trainer.name.replace(/^Factory Head /, '')}, has appeared!
					</strong> :
					<>Next opponent: <strong>{trainer.name}</strong></>}
				<br />{this.trainerStyle}
			</div>
		</div>;
	}

	renderPrep(run: FactoryRun, info: FactoryRunInfo) {
		const trainer = run.trainer!;
		const { leads } = info;
		return <div class="factory-screen">
			{this.renderNotice(run)}
			{this.renderOpponent(trainer)}
			<h3>Your team</h3>
			<div class="factory-sets">
				{run.team.map((set, i) => <SetCard set={set} badge={i < leads ? 'Lead' : ''} />)}
			</div>
			<p>
				<button class="button factory-primary" onClick={() => this.action('startBattle')}>
					{trainer.isHead ? 'Challenge the Factory Head!' : 'Battle!'}
				</button> {}
				<button
					class="button" onClick={() => {
						if (confirm(`Give up this challenge? Your streak of ${run.wins} will be recorded.`)) this.action('abandon');
					}}
				>Give up</button>
			</p>
		</div>;
	}

	renderSwap(run: FactoryRun, info: FactoryRunInfo) {
		const defeated = run.defeated!;
		const { leads } = info;
		const keeping = run.team.filter((_, i) => i !== run.swapOut).map(baseSpeciesID);
		return <div class="factory-screen">
			{this.renderNotice(run)}
			{run.trainer && this.renderOpponent(run.trainer)}
			<p>
				Would you like to swap a Pokémon? You may trade one of yours for one of {defeated.name}'s: first pick
				the Pokémon to let go, then the one to take. The new Pokémon takes its place in your lineup.
			</p>
			<h3>Your team</h3>
			<div class="factory-sets">
				{run.team.map((set, i) => {
					const selected = run.swapOut === i;
					return <SetCard set={set} selected={selected} badge={selected ? 'Trading away' : i < leads ? 'Lead' : ''}>
						{selected ?
							<button class="button" onClick={() => this.action('selectSwapOut', null)}>Keep</button> :
							<button class="button" onClick={() => this.action('selectSwapOut', i)}>Trade away</button>}
					</SetCard>;
				})}
			</div>
			<h3>{defeated.name}'s team</h3>
			<div class="factory-sets">
				{defeated.team.map((set, i) => {
					const unavailable = run.swapOut === null || keeping.includes(baseSpeciesID(set));
					return <SetCard set={set} dim={unavailable}>
						<button class="button" disabled={unavailable} onClick={() => this.action('takeFromDefeated', i)}>
							Take
						</button>
					</SetCard>;
				})}
			</div>
			<p><button class="button factory-primary" onClick={() => this.action('keepTeam')}>Keep my team</button></p>
		</div>;
	}

	renderBattle() {
		const setup = this.battleSetup!;
		const battle = this.battle;
		const inProgress = battle && !battle.ended && this.battleResult === null;
		return <div class="factory-screen factory-battle-screen">
			<div class="factory-battle">
				<BattleFrame key={this.battleCount} onMount={this.attachBattle} />
				<div class="battle-controls factory-controls" role="region" aria-label="Battle controls">
					{this.renderBattleControls()}
				</div>
			</div>
			<p class="factory-battle-footer">
				Battle {setup.battleNumber} against <strong>{setup.trainer.name}</strong> {}
				{inProgress && <button class="button" onClick={this.forfeit}>Forfeit</button>}
			</p>
		</div>;
	}

	override render() {
		const save = this.save;
		let screen;
		if (!save) {
			screen = <p class="factory-loading">Loading the Battle Factory&hellip;</p>;
		} else if (this.battleSetup) {
			screen = this.renderBattle();
		} else {
			const run = save.run;
			const info = this.info;
			if (!run || run.phase === 'over' || !info) {
				screen = this.renderStart();
			} else if (run.phase === 'rent') {
				screen = this.renderRent(run, info);
			} else if (run.phase === 'prep') {
				screen = this.renderPrep(run, info);
			} else if (run.phase === 'swap') {
				screen = this.renderSwap(run, info);
			} else {
				// 'battle' without a battle: the worker is about to start it
				screen = <p class="factory-loading">Starting the battle&hellip;</p>;
			}
		}
		return <div class={`factory${this.busy ? ' busy' : ''}`}>
			{this.renderHeader()}
			{screen}
		</div>;
	}
}

const appRoot = document.getElementById('factory-app')!;
appRoot.innerHTML = '';
preact.render(<FactoryApp />, appRoot);
