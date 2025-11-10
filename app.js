// --- Global state ---

let players = [];
let teams = [];
let matches = [];          // R1 matches list
let winnersBracket = [];   // [round][match]
let mysteryOutEntries = [];
let specialShots = [];     // Big Hits

let teamLosses = {};       // teamId -> 0,1,2
let losersMatches = [];    // flat list
let losersWaitingQueue = [];

let finalsState = {
  match1Winner: null,
  match2Winner: null,
  champion: null,
  runnerUp: null
};

let tournamentLocked = false;

// Track the last losers bracket layout for SVG lines
let lastLoserRoundsForLines = [];

// View mode: "classic" or "knockout"
let bracketViewMode = "classic";

// Player DB key
const PLAYER_DB_KEY = "dartPlayerDatabase";
let playerDatabase = [];

// Tournament state key for cross-tab sync
const TOURNAMENT_STATE_KEY = "dartTournamentState";

// 1..180 -> possible Master Out or not
let possibleOutMap = {};

// --- DOM READY ---

document.addEventListener("DOMContentLoaded", () => {
  const playerForm = document.getElementById("player-form");
  const generateTeamsBtn = document.getElementById("generate-teams-btn");
  const generateMatchesBtn = document.getElementById("generate-matches-btn");
  const reseedBracketBtn = document.getElementById("reseed-bracket-btn");
  const manualTeamForm = document.getElementById("manual-team-form");
  const mysteryOutForm = document.getElementById("mystery-out-form");
  const featsForm = document.getElementById("feats-form");
  const calculatePayoutsBtn = document.getElementById("calculate-payouts-btn");
  const finalsMatch1Btn = document.getElementById("finals-match1-btn");
  const finalsMatch2Btn = document.getElementById("finals-match2-btn");
  const saveBtn = document.getElementById("save-tournament-btn");
  const loadBtn = document.getElementById("load-tournament-btn");
  const displayModeBtn = document.getElementById("toggle-display-mode-btn");
  const loadSavedPlayersBtn = document.getElementById("load-saved-players-btn");
  const clearSavedPlayersBtn = document.getElementById("clear-saved-players-btn");
  const mysteryFullscreenBtn = document.getElementById("mystery-fullscreen-btn");
  const mysteryOpenTabBtn = document.getElementById("mystery-open-tab-btn");
  const bracketViewModeSelect = document.getElementById("bracket-view-mode");

  initPlayerDatabase();
  buildPossibleOutMap();

  playerForm.addEventListener("submit", handleAddPlayer);
  generateTeamsBtn.addEventListener("click", handleGenerateTeams);
  generateMatchesBtn.addEventListener("click", handleGenerateBracket);
  reseedBracketBtn.addEventListener("click", handleReseedBracket);
  manualTeamForm.addEventListener("submit", handleManualTeamAdd);
  mysteryOutForm.addEventListener("submit", handleMysteryOutAdd);
  if (featsForm) featsForm.addEventListener("submit", handleAddSpecialShot);
  calculatePayoutsBtn.addEventListener("click", handleCalculatePayouts);
  finalsMatch1Btn.addEventListener("click", () => handleFinalMatch(1));
  finalsMatch2Btn.addEventListener("click", () => handleFinalMatch(2));
  saveBtn.addEventListener("click", saveTournamentState);
  loadBtn.addEventListener("click", loadTournamentState);
  displayModeBtn.addEventListener("click", toggleDisplayMode);
  loadSavedPlayersBtn.addEventListener("click", handleLoadSavedPlayers);
  clearSavedPlayersBtn.addEventListener("click", handleClearSavedPlayers);
  if (mysteryFullscreenBtn) mysteryFullscreenBtn.addEventListener("click", fullscreenMysteryOut);
  if (mysteryOpenTabBtn) mysteryOpenTabBtn.addEventListener("click", openMysteryOutDisplayTab);

  if (bracketViewModeSelect) {
    bracketViewModeSelect.addEventListener("change", () => {
      bracketViewMode = bracketViewModeSelect.value || "classic";
      applyBracketViewMode();
    });
  }

  // Initial render (blank state)
  rerenderAll();

  // If this tab is opened as a pure Mystery-Out display tab, load state from storage
  if (window.location.hash === "#mystery-display") {
    enterMysteryDisplayOnlyMode();
    autoSyncFromStorageOnce();
  }

  // Listen for cross-tab updates (other tab changing state)
  window.addEventListener("storage", (e) => {
    if (e.key === TOURNAMENT_STATE_KEY && e.newValue) {
      try {
        const state = JSON.parse(e.newValue);
        applyTournamentState(state);
        rerenderAll();
      } catch (err) {
        console.error("Failed to apply tournament state from storage event", err);
      }
    }
  });

  // Redraw SVG lines on resize
  window.addEventListener("resize", () => {
    drawBracketLines("winners-bracket", winnersBracket);
    drawBracketLines("losers-bracket", lastLoserRoundsForLines);
  });
});

// --- Player DB ---

function initPlayerDatabase() {
  const data = localStorage.getItem(PLAYER_DB_KEY);
  if (!data) {
    playerDatabase = [];
    return;
  }
  try {
    playerDatabase = JSON.parse(data) || [];
  } catch {
    playerDatabase = [];
  }
}

function savePlayerDatabase() {
  try {
    localStorage.setItem(PLAYER_DB_KEY, JSON.stringify(playerDatabase));
  } catch (e) {
    console.error("Failed to save player database", e);
  }
}

function addPlayerToDatabase(player) {
  const exists = playerDatabase.some(
    p =>
      p.firstName === player.firstName &&
      p.lastName === player.lastName &&
      p.nickname === player.nickname &&
      p.gender === player.gender
  );
  if (!exists) {
    playerDatabase.push({ ...player, paid: false });
    savePlayerDatabase();
  }
}

function handleLoadSavedPlayers() {
  if (!playerDatabase.length) {
    alert("No saved players in the database.");
    return;
  }

  let added = 0;
  playerDatabase.forEach(dbPlayer => {
    const exists = players.some(
      p =>
        p.firstName === dbPlayer.firstName &&
        p.lastName === dbPlayer.lastName &&
        p.nickname === dbPlayer.nickname &&
        p.gender === dbPlayer.gender
    );
    if (!exists) {
      players.push({
        id: Date.now() + Math.floor(Math.random() * 1e6),
        firstName: dbPlayer.firstName,
        lastName: dbPlayer.lastName,
        nickname: dbPlayer.nickname,
        gender: dbPlayer.gender,
        paid: false
      });
      added++;
    }
  });

  alert(
    added
      ? `Loaded ${added} player(s) from Saved Player DB.`
      : "All saved players are already in this tournament."
  );

  rerenderAll();
  persistTournamentStateSilent();
}

function handleClearSavedPlayers() {
  if (!confirm("Clear the Saved Player Database?")) return;
  playerDatabase = [];
  savePlayerDatabase();
  alert("Saved Player DB cleared.");
}

// --- Master Out map (1..180) --------------------

function buildPossibleOutMap() {
  possibleOutMap = {};
  for (let n = 1; n <= 180; n++) {
    possibleOutMap[n] = false;
  }

  const scores = [];
  for (let v = 1; v <= 20; v++) {
    scores.push(v, 2 * v, 3 * v);
  }
  scores.push(25, 50);

  const finishing = [];
  for (let v = 1; v <= 20; v++) {
    finishing.push(2 * v, 3 * v);
  }
  finishing.push(50);

  finishing.forEach(last => {
    if (last >= 1 && last <= 180) possibleOutMap[last] = true;
  });

  scores.forEach(d1 => {
    finishing.forEach(last => {
      const sum = d1 + last;
      if (sum >= 1 && sum <= 180) possibleOutMap[sum] = true;
    });
  });

  scores.forEach(d1 => {
    scores.forEach(d2 => {
      finishing.forEach(last => {
        const sum = d1 + d2 + last;
        if (sum >= 1 && sum <= 180) possibleOutMap[sum] = true;
      });
    });
  });
}

// --- Players ------------------------------------

function handleAddPlayer(e) {
  e.preventDefault();

  const fn = document.getElementById("firstName").value.trim();
  const ln = document.getElementById("lastName").value.trim();
  const nick = document.getElementById("nickname").value.trim();
  const gender = document.getElementById("gender").value;

  if (!fn || !ln || !gender) {
    alert("Please enter first name, last name, and gender.");
    return;
  }

  const p = {
    id: Date.now(),
    firstName: fn,
    lastName: ln,
    nickname: nick,
    gender,
    paid: false
  };

  players.push(p);
  addPlayerToDatabase(p);

  document.getElementById("firstName").value = "";
  document.getElementById("lastName").value = "";
  document.getElementById("nickname").value = "";
  document.getElementById("gender").value = "";

  rerenderAll();
  persistTournamentStateSilent();
}

function formatDisplayName(player) {
  if (!player) return "";
  if (player.nickname) {
    return `${player.firstName} "${player.nickname}" ${player.lastName}`;
  }
  return `${player.firstName} ${player.lastName}`;
}

function renderPlayers() {
  const tbody = document.querySelector("#players-table tbody");
  tbody.innerHTML = "";

  players.forEach((p, index) => {
    const tr = document.createElement("tr");

    const tdIdx = document.createElement("td");
    tdIdx.textContent = index + 1;

    const tdName = document.createElement("td");
    tdName.textContent = formatDisplayName(p);

    const tdGender = document.createElement("td");
    tdGender.textContent = p.gender;

    const tdPaid = document.createElement("td");
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = p.paid;
    cb.addEventListener("change", () => {
      p.paid = cb.checked;
      renderSummary();
      persistTournamentStateSilent();
    });
    tdPaid.appendChild(cb);

    const tdActions = document.createElement("td");
    const btn = document.createElement("button");
    btn.textContent = "Remove";
    btn.className = "danger";
    btn.addEventListener("click", () => removePlayer(p.id));
    tdActions.appendChild(btn);

    tr.appendChild(tdIdx);
    tr.appendChild(tdName);
    tr.appendChild(tdGender);
    tr.appendChild(tdPaid);
    tr.appendChild(tdActions);
    tbody.appendChild(tr);
  });

  renderSummary();
}

function removePlayer(playerId) {
  if (!confirm("Remove this player?")) return;
  players = players.filter(p => p.id !== playerId);

  teams = teams.filter(
    t =>
      t.player1.id !== playerId &&
      (!t.player2 || t.player2.id !== playerId)
  );

  resetTournamentState();

  rerenderAll();
  persistTournamentStateSilent();
}

function getPlayerById(id) {
  return players.find(p => p.id === id) || null;
}

// --- Summary -------------------------------------

function renderSummary() {
  const totalPlayers = players.length;
  const paidPlayers = players.filter(p => p.paid).length;
  const unpaidPlayers = totalPlayers - paidPlayers;

  const totalTeams = teams.length;
  const totalMatches = matches.length;

  document.getElementById("summary-players-total").textContent = totalPlayers;
  document.getElementById("summary-players-paid").textContent = paidPlayers;
  document.getElementById("summary-players-unpaid").textContent = unpaidPlayers;
  document.getElementById("summary-teams-total").textContent = totalTeams;
  document.getElementById("summary-matches-total").textContent = totalMatches;
}

// --- Utility -------------------------------------

function shuffleArray(arr) {
  const copy = arr.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function formatTeamLabel(team) {
  if (!team) return "TBD";
  const p1 = formatDisplayName(team.player1);
  const p2 = team.player2 ? formatDisplayName(team.player2) : "(bye)";
  return `Team ${team.id}: ${p1} & ${p2}`;
}

function getTeamLosses(team) {
  if (!team) return 0;
  return teamLosses[team.id] || 0;
}

function formatTeamLabelWithLosses(team) {
  const base = formatTeamLabel(team);
  const losses = getTeamLosses(team);
  return `${base} (L: ${losses})`;
}

function resetTournamentState() {
  matches = [];
  winnersBracket = [];
  losersMatches = [];
  losersWaitingQueue = [];
  teamLosses = {};
  finalsState = {
    match1Winner: null,
    match2Winner: null,
    champion: null,
    runnerUp: null
  };
  tournamentLocked = false;
  lastLoserRoundsForLines = [];
  updateLockedUI();
}

// --- Teams ---------------------------------------

function handleGenerateTeams() {
  if (tournamentLocked) {
    alert("Tournament in progress – cannot regenerate teams.");
    return;
  }
  if (players.length < 2) {
    alert("Need at least 2 players.");
    return;
  }

  const shuffled = shuffleArray(players);
  teams = [];
  let teamId = 1;
  for (let i = 0; i < shuffled.length; i += 2) {
    const p1 = shuffled[i];
    const p2 = shuffled[i + 1] || null;
    teams.push({ id: teamId++, player1: p1, player2: p2 });
  }

  resetTournamentState();
  rerenderAll();
  persistTournamentStateSilent();
}

function renderTeams() {
  const tbody = document.querySelector("#teams-table tbody");
  tbody.innerHTML = "";

  teams.forEach(team => {
    const tr = document.createElement("tr");

    const tdId = document.createElement("td");
    tdId.textContent = team.id;

    const tdP1 = document.createElement("td");
    tdP1.textContent = formatDisplayName(team.player1);

    const tdP2 = document.createElement("td");
    tdP2.textContent = team.player2
      ? formatDisplayName(team.player2)
      : "(waiting / bye)";

    tr.appendChild(tdId);
    tr.appendChild(tdP1);
    tr.appendChild(tdP2);
    tbody.appendChild(tr);
  });

  renderSummary();
}

function populateManualTeamSelects() {
  const s1 = document.getElementById("manualPlayer1");
  const s2 = document.getElementById("manualPlayer2");
  if (!s1 || !s2) return;

  const usedIds = new Set();
  teams.forEach(t => {
    usedIds.add(t.player1.id);
    if (t.player2) usedIds.add(t.player2.id);
  });

  const available = players.filter(p => !usedIds.has(p.id));

  function fillSelect(sel) {
    sel.innerHTML = "";

    if (available.length < 2) {
      sel.disabled = true;
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "Not enough available players";
      sel.appendChild(opt);
      return;
    }

    sel.disabled = false;

    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "Select player…";
    sel.appendChild(placeholder);

    available.forEach(p => {
      const opt = document.createElement("option");
      opt.value = String(p.id);
      opt.textContent = formatDisplayName(p);
      sel.appendChild(opt);
    });
  }

  fillSelect(s1);
  fillSelect(s2);
}

function handleManualTeamAdd(e) {
  e.preventDefault();

  if (tournamentLocked) {
    alert("Tournament in progress – cannot add teams.");
    return;
  }

  const id1 = parseInt(document.getElementById("manualPlayer1").value, 10);
  const id2 = parseInt(document.getElementById("manualPlayer2").value, 10);

  if (!id1 || !id2 || id1 === id2) {
    alert("Select two different players.");
    return;
  }

  const p1 = players.find(p => p.id === id1);
  const p2 = players.find(p => p.id === id2);
  if (!p1 || !p2) {
    alert("Invalid players.");
    return;
  }

  const nextId = teams.length ? Math.max(...teams.map(t => t.id)) + 1 : 1;
  teams.push({ id: nextId, player1: p1, player2: p2 });

  document.getElementById("manualPlayer1").value = "";
  document.getElementById("manualPlayer2").value = "";

  resetTournamentState();
  rerenderAll();
  persistTournamentStateSilent();
}

// --- Bracket generation --------------------------

function buildWinnersBracket() {
  winnersBracket = [];
  matches = [];
  losersMatches = [];
  losersWaitingQueue = [];
  teamLosses = {};
  finalsState = {
    match1Winner: null,
    match2Winner: null,
    champion: null,
    runnerUp: null
  };
  lastLoserRoundsForLines = [];

  const teamCount = teams.length;
  if (teamCount < 2) return;

  const rounds = Math.ceil(Math.log2(teamCount));
  const bracketSize = 1 << rounds;
  const matchCount = bracketSize / 2;

  teams.forEach(t => {
    teamLosses[t.id] = 0;
  });

  const orderedTeams = teams.slice();
  const buckets = Array.from({ length: matchCount }, () => []);
  let idx = 0;
  orderedTeams.forEach(team => {
    buckets[idx].push(team);
    idx = (idx + 1) % matchCount;
  });

  let nextMatchId = 1;
  const round1 = [];

  buckets.forEach(bucket => {
    const t1 = bucket[0] || null;
    const t2 = bucket[1] || null;
    const match = {
      id: nextMatchId++,
      round: 1,
      team1: t1,
      team2: t2,
      winner: null,
      board: null
    };
    round1.push(match);
  });

  winnersBracket.push(round1);
  matches = round1.map(m => ({
    id: m.id,
    team1: m.team1,
    team2: m.team2,
    winner: null,
    board: null
  }));

  let prevRound = round1;
  for (let r = 2; r <= rounds; r++) {
    const newRound = [];
    for (let i = 0; i < prevRound.length / 2; i++) {
      newRound.push({
        id: nextMatchId++,
        round: r,
        team1: null,
        team2: null,
        winner: null,
        board: null
      });
    }
    winnersBracket.push(newRound);
    prevRound = newRound;
  }
}

function handleGenerateBracket() {
  if (!teams.length) {
    alert("Build teams first.");
    return;
  }
  if (tournamentLocked) {
    alert("Tournament in progress – cannot regenerate bracket.");
    return;
  }

  buildWinnersBracket();
  rerenderAll();
  persistTournamentStateSilent();
}

function handleReseedBracket() {
  if (tournamentLocked) {
    alert("Tournament in progress – cannot reseed.");
    return;
  }
  if (teams.length < 2) {
    alert("Need at least 2 teams.");
    return;
  }
  if (!confirm("Reseed will reset all results and randomize the bracket. Continue?")) {
    return;
  }

  teams = shuffleArray(teams);
  buildWinnersBracket();
  rerenderAll();
  persistTournamentStateSilent();
}

// --- Locking -------------------------------------

function ensureTournamentLocked() {
  if (!tournamentLocked) {
    tournamentLocked = true;
    updateLockedUI();
  }
}

function updateLockedUI() {
  const genBtn = document.getElementById("generate-teams-btn");
  const reseedBtn = document.getElementById("reseed-bracket-btn");
  if (genBtn) genBtn.disabled = tournamentLocked;
  if (reseedBtn) reseedBtn.disabled = tournamentLocked;
}

// --- Losses & Loser bracket ----------------------

function recordLoss(team) {
  if (!team) return;
  if (teamLosses[team.id] == null) {
    teamLosses[team.id] = 0;
  }
  teamLosses[team.id] += 1;

  if (teamLosses[team.id] === 1) {
    addTeamToLosersQueue(team);
  }
}

function addTeamToLosersQueue(team) {
  losersWaitingQueue.push(team);
  if (losersWaitingQueue.length >= 2) {
    const t1 = losersWaitingQueue.shift();
    const t2 = losersWaitingQueue.shift();
    const index = losersMatches.length;
    const round = Math.floor(index / 2) + 1;
    losersMatches.push({
      id: index + 1,
      round,
      team1: t1,
      team2: t2,
      winner: null,
      board: null
    });
    renderLosersBracket();
    renderFinalsSection();
    renderStandings();
    renderCourtAssignments();
    persistTournamentStateSilent();
  }
}

// --- Winner bracket rendering --------------------

function renderWinnersBracket() {
  const container = document.getElementById("winners-bracket");
  if (!container) return;
  container.innerHTML = "";

  if (!winnersBracket.length) {
    container.textContent = "Generate the winner bracket to view it here.";
    return;
  }

  winnersBracket.forEach((roundMatches, rIndex) => {
    const roundDiv = document.createElement("div");
    roundDiv.className = "bracket-round";

    const roundTitle = document.createElement("div");
    roundTitle.className = "bracket-round-title";
    roundTitle.textContent = `Round ${rIndex + 1}`;
    roundDiv.appendChild(roundTitle);

    for (let i = 0; i < roundMatches.length; i += 2) {
      const pairDiv = document.createElement("div");
      const remaining = roundMatches.length - i;
      pairDiv.className = remaining >= 2 ? "match-pair" : "match-pair single";

      const matchA = roundMatches[i];
      if (matchA) {
        pairDiv.appendChild(createMatchBoxWithBoard(matchA, rIndex, i, true));
      }

      if (remaining >= 2) {
        const matchB = roundMatches[i + 1];
        if (matchB) {
          pairDiv.appendChild(createMatchBoxWithBoard(matchB, rIndex, i + 1, true));
        }
      }

      roundDiv.appendChild(pairDiv);
    }

    container.appendChild(roundDiv);
  });

  drawBracketLines("winners-bracket", winnersBracket);
  renderCourtAssignments();
}

function renderLosersBracket() {
  const container = document.getElementById("losers-bracket");
  if (!container) return;
  container.innerHTML = "";

  if (!losersMatches.length) {
    container.textContent = "No teams in the loser bracket yet.";
    lastLoserRoundsForLines = [];
    renderCourtAssignments();
    return;
  }

  const roundsMap = new Map();
  losersMatches.forEach(m => {
    const r = m.round || 1;
    if (!roundsMap.has(r)) roundsMap.set(r, []);
    roundsMap.get(r).push(m);
  });

  const roundNumbers = Array.from(roundsMap.keys()).sort((a, b) => a - b);
  const roundsArray = [];

  roundNumbers.forEach((roundNum, idx) => {
    const matchesList = roundsMap.get(roundNum);
    roundsArray[idx] = matchesList;

    const roundDiv = document.createElement("div");
    roundDiv.className = "bracket-round";

    const roundTitle = document.createElement("div");
    roundTitle.className = "bracket-round-title";
    roundTitle.textContent = `Round ${roundNum}`;
    roundDiv.appendChild(roundTitle);

    for (let i = 0; i < matchesList.length; i += 2) {
      const pairDiv = document.createElement("div");
      const remaining = matchesList.length - i;
      pairDiv.className = remaining >= 2 ? "match-pair" : "match-pair single";

      const matchA = matchesList[i];
      if (matchA) {
        pairDiv.appendChild(createMatchBoxWithBoard(matchA, idx, i, false));
      }
      if (remaining >= 2) {
        const matchB = matchesList[i + 1];
        if (matchB) {
          pairDiv.appendChild(createMatchBoxWithBoard(matchB, idx, i + 1, false));
        }
      }

      roundDiv.appendChild(pairDiv);
    }

    container.appendChild(roundDiv);
  });

  lastLoserRoundsForLines = roundsArray;
  drawBracketLines("losers-bracket", roundsArray);
  renderCourtAssignments();
}

function createMatchBoxWithBoard(match, roundIndex, matchIndex, isWinner) {
  const box = document.createElement("div");
  box.className = "match-box";
  box.dataset.round = String(roundIndex);
  box.dataset.matchIndex = String(matchIndex);

  const label = document.createElement("div");
  label.className = "match-label";
  label.textContent = `Match ${match.id}`;
  box.appendChild(label);

  const t1Div = document.createElement("div");
  t1Div.className = "team-line";

  const t2Div = document.createElement("div");
  t2Div.className = "team-line";

  const t1Text = match.team1
    ? formatTeamLabelWithLosses(match.team1)
    : isWinner ? "TBD / BYE" : "TBD";
  const t2Text = match.team2
    ? formatTeamLabelWithLosses(match.team2)
    : isWinner ? "TBD / BYE" : "TBD";

  t1Div.textContent = t1Text;
  t2Div.textContent = t2Text;

  if (isWinner && roundIndex === 0 && !tournamentLocked) {
    t1Div.classList.add("team-line-editable");
    t2Div.classList.add("team-line-editable");

    t1Div.addEventListener("click", ev => {
      ev.stopPropagation();
      showTeamSelectInline(match, 1, t1Div);
    });
    t2Div.addEventListener("click", ev => {
      ev.stopPropagation();
      showTeamSelectInline(match, 2, t2Div);
    });
  }

  if (match.winner) {
    if (match.team1 && match.winner.id === match.team1.id) {
      t1Div.classList.add("win");
      t2Div.classList.add("loss");
    } else if (match.team2 && match.winner.id === match.team2.id) {
      t2Div.classList.add("win");
      t1Div.classList.add("loss");
    }
  }

  box.appendChild(t1Div);
  box.appendChild(t2Div);

  if (match.winner) {
    const winnerLabel = document.createElement("div");
    winnerLabel.className = "match-label";
    winnerLabel.textContent = `Winner: Team ${match.winner.id}`;
    box.appendChild(winnerLabel);
  }

  const boardSelect = document.createElement("select");

  const defOpt = document.createElement("option");
  defOpt.value = "";
  defOpt.textContent = "Board -";
  boardSelect.appendChild(defOpt);

  for (let i = 1; i <= 20; i++) {
    const opt = document.createElement("option");
    opt.value = String(i);
    opt.textContent = `Board ${i}`;
    if (match.board === i) opt.selected = true;
    boardSelect.appendChild(opt);
  }

  boardSelect.addEventListener("click", ev => ev.stopPropagation());

  boardSelect.addEventListener("change", () => {
    const val = parseInt(boardSelect.value, 10);
    match.board = isNaN(val) ? null : val;

    if (isWinner && roundIndex === 0) {
      const rowMatch = matches.find(m => m.id === match.id);
      if (rowMatch) {
        rowMatch.board = match.board;
        renderMatches();
        persistTournamentStateSilent();
        return;
      }
    }

    renderCourtAssignments();
    persistTournamentStateSilent();
  });

  box.appendChild(boardSelect);

  box.addEventListener("click", () => {
    if (isWinner) {
      chooseWinnerForMatch(roundIndex, matchIndex);
    } else {
      const index = losersMatches.indexOf(match);
      if (index >= 0) chooseWinnerForLosersMatch(index);
    }
  });

  return box;
}

function showTeamSelectInline(match, slot, containerDiv) {
  if (tournamentLocked) return;
  if (!teams.length) {
    alert("No teams yet.");
    return;
  }

  containerDiv.innerHTML = "";

  const select = document.createElement("select");
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = "Select team…";
  select.appendChild(placeholder);

  const clearOpt = document.createElement("option");
  clearOpt.value = "clear";
  clearOpt.textContent = "Empty / BYE";
  select.appendChild(clearOpt);

  teams.forEach(team => {
    const opt = document.createElement("option");
    opt.value = String(team.id);
    opt.textContent = formatTeamLabel(team);
    select.appendChild(opt);
  });

  select.addEventListener("click", ev => ev.stopPropagation());

  select.addEventListener("change", () => {
    const val = select.value;
    if (!val) return;

    if (val === "clear") {
      if (slot === 1) match.team1 = null;
      else match.team2 = null;
    } else {
      const teamId = parseInt(val, 10);
      const team = teams.find(t => t.id === teamId);
      if (!team) return;

      const round1 = winnersBracket[0] || [];
      round1.forEach(m => {
        if (m === match) return;
        if (m.team1 && m.team1.id === teamId) m.team1 = null;
        if (m.team2 && m.team2.id === teamId) m.team2 = null;
      });

      if (slot === 1) match.team1 = team;
      else match.team2 = team;
    }

    const rowMatch = matches.find(m => m.id === match.id);
    if (rowMatch) {
      rowMatch.team1 = match.team1;
      rowMatch.team2 = match.team2;
    }

    rerenderAll();
    persistTournamentStateSilent();
  });

  containerDiv.appendChild(select);
  select.focus();
}

function setMatchWinner(roundIndex, matchIndex, winnerTeam) {
  const match = winnersBracket[roundIndex][matchIndex];
  if (!match) return;

  match.winner = winnerTeam;
  ensureTournamentLocked();

  let loser = null;
  if (match.team1 && match.team2) {
    loser = match.team1.id === winnerTeam.id ? match.team2 : match.team1;
  }

  if (loser) recordLoss(loser);

  if (roundIndex === 0) {
    const rowMatch = matches.find(m => m.id === match.id);
    if (rowMatch) rowMatch.winner = winnerTeam;
  }

  if (roundIndex + 1 < winnersBracket.length) {
    const nextRound = winnersBracket[roundIndex + 1];
    const nextIndex = Math.floor(matchIndex / 2);
    const nextMatch = nextRound[nextIndex];

    if (matchIndex % 2 === 0) nextMatch.team1 = winnerTeam;
    else nextMatch.team2 = winnerTeam;
  }

  rerenderAll();
  persistTournamentStateSilent();
}

function chooseWinnerForMatch(roundIndex, matchIndex) {
  const match = winnersBracket[roundIndex][matchIndex];
  if (!match) return;

  const hasT1 = !!match.team1;
  const hasT2 = !!match.team2;

  if (!hasT1 && !hasT2) {
    alert("No teams assigned for this match.");
    return;
  }

  if (hasT1 && !hasT2) {
    setMatchWinner(roundIndex, matchIndex, match.team1);
    return;
  }
  if (!hasT1 && hasT2) {
    setMatchWinner(roundIndex, matchIndex, match.team2);
    return;
  }

  const opt1 = formatTeamLabelWithLosses(match.team1);
  const opt2 = formatTeamLabelWithLosses(match.team2);

  const choice = prompt(
    `Select winner for Match ${match.id}:\n1) ${opt1}\n2) ${opt2}\n\nEnter 1 or 2.`
  );
  if (choice === "1") {
    setMatchWinner(roundIndex, matchIndex, match.team1);
  } else if (choice === "2") {
    setMatchWinner(roundIndex, matchIndex, match.team2);
  }
}

function setLosersMatchWinner(matchIndex, winnerTeam) {
  const match = losersMatches[matchIndex];
  if (!match) return;

  if (match.winner) {
    alert("This loser match already has a winner. Use Reset/Reseed to clear.");
    return;
  }

  match.winner = winnerTeam;
  ensureTournamentLocked();

  let loser = null;
  if (match.team1 && match.team2) {
    loser = match.team1.id === winnerTeam.id ? match.team2 : match.team1;
  }
  if (loser) recordLoss(loser);

  addTeamToLosersQueue(winnerTeam);

  rerenderAll();
  persistTournamentStateSilent();
}

function chooseWinnerForLosersMatch(globalIndex) {
  const match = losersMatches[globalIndex];
  if (!match) return;

  const hasT1 = !!match.team1;
  const hasT2 = !!match.team2;

  if (!hasT1 && !hasT2) {
    alert("No teams assigned.");
    return;
  }
  if (hasT1 && !hasT2) {
    setLosersMatchWinner(globalIndex, match.team1);
    return;
  }
  if (!hasT1 && hasT2) {
    setLosersMatchWinner(globalIndex, match.team2);
    return;
  }

  const opt1 = formatTeamLabelWithLosses(match.team1);
  const opt2 = formatTeamLabelWithLosses(match.team2);

  const choice = prompt(
    `Select winner for Loser Match ${match.id} (Round ${match.round || 1}):\n1) ${opt1}\n2) ${opt2}\n\nEnter 1 or 2.`
  );
  if (choice === "1") {
    setLosersMatchWinner(globalIndex, match.team1);
  } else if (choice === "2") {
    setLosersMatchWinner(globalIndex, match.team2);
  }
}

// --- Round 1 match table -------------------------

function renderMatches() {
  const tbody = document.querySelector("#matches-table tbody");
  if (!tbody) return;
  tbody.innerHTML = "";

  matches.forEach(m => {
    const tr = document.createElement("tr");

    const tdId = document.createElement("td");
    tdId.textContent = m.id + (m.winner ? " ⭐" : "");

    const tdA = document.createElement("td");
    tdA.textContent = m.team1 ? formatTeamLabelWithLosses(m.team1) : "TBD / BYE";
    if (m.winner && m.team1 && m.winner.id === m.team1.id) {
      tdA.textContent += " (WIN)";
    }

    const tdB = document.createElement("td");
    tdB.textContent = m.team2 ? formatTeamLabelWithLosses(m.team2) : "TBD / BYE";
    if (m.winner && m.team2 && m.winner.id === m.team2.id) {
      tdB.textContent += " (WIN)";
    }

    const tdBoard = document.createElement("td");
    tdBoard.textContent = m.board ? `Board ${m.board}` : "-";

    tr.appendChild(tdId);
    tr.appendChild(tdA);
    tr.appendChild(tdB);
    tr.appendChild(tdBoard);
    tbody.appendChild(tr);
  });

  renderSummary();
  renderCourtAssignments();
}

// --- Finals / King Seat --------------------------

function getKingSeatTeam() {
  if (!winnersBracket.length) return null;
  const lastRound = winnersBracket[winnersBracket.length - 1];
  if (!lastRound.length) return null;
  const finalMatch = lastRound[lastRound.length - 1];
  return finalMatch.winner || null;
}

function getLosersChampionTeam() {
  if (!losersMatches.length) return null;
  const lastMatch = losersMatches[losersMatches.length - 1];
  return lastMatch.winner || null;
}

function handleFinalMatch(n) {
  const king = getKingSeatTeam();
  const challenger = getLosersChampionTeam();
  if (!king || !challenger) {
    alert("Need winners champion and losers champion first.");
    return;
  }
  if (finalsState.champion) {
    alert("Finals already decided.");
    return;
  }

  ensureTournamentLocked();

  if (n === 2) {
    if (!finalsState.match1Winner) {
      alert("Play Match 1 first.");
      return;
    }
    if (finalsState.match1Winner.id === king.id) {
      alert("King seat already won Match 1 – no Match 2 needed.");
      return;
    }
  }

  const kingLabel = formatTeamLabelWithLosses(king);
  const chalLabel = formatTeamLabelWithLosses(challenger);

  const choice = prompt(
    `Select winner for Finals Match ${n}:\n1) King seat: ${kingLabel}\n2) Challenger: ${chalLabel}\n\nEnter 1 or 2.`
  );
  if (choice !== "1" && choice !== "2") return;

  const winner = choice === "1" ? king : challenger;
  const loser = choice === "1" ? challenger : king;

  if (n === 1) {
    finalsState.match1Winner = winner;
    if (winner.id === king.id) {
      finalsState.champion = king;
      finalsState.runnerUp = challenger;
    }
  } else {
    finalsState.match2Winner = winner;
    finalsState.champion = winner;
    finalsState.runnerUp = winner.id === king.id ? challenger : king;
  }

  if (winner === challenger) {
    recordLoss(king);
  } else {
    recordLoss(challenger);
  }

  renderFinalsSection();
  renderStandings();
  renderSummary();
  renderCourtAssignments();
  persistTournamentStateSilent();
}

function renderFinalsSection() {
  const king = getKingSeatTeam();
  const loserChamp = getLosersChampionTeam();

  document.getElementById("king-seat-team").textContent =
    king ? formatTeamLabel(king) : "TBD";
  document.getElementById("losers-champion-team").textContent =
    loserChamp ? formatTeamLabel(loserChamp) : "TBD";

  document.getElementById("champion-label").textContent =
    finalsState.champion ? formatTeamLabel(finalsState.champion) : "TBD";
  document.getElementById("runnerup-label").textContent =
    finalsState.runnerUp ? formatTeamLabel(finalsState.runnerUp) : "TBD";

  document.getElementById("finals-match1-result").textContent =
    finalsState.match1Winner
      ? `Match 1 Winner: ${formatTeamLabel(finalsState.match1Winner)}`
      : "";

  document.getElementById("finals-match2-result").textContent =
    finalsState.match2Winner
      ? `Match 2 Winner: ${formatTeamLabel(finalsState.match2Winner)}`
      : "";
}

// --- SVG connector lines -------------------------

function drawBracketLines(containerId, roundsArray) {
  const container = document.getElementById(containerId);
  if (!container) return;

  const old = container.querySelector("svg.svg-connector-layer");
  if (old) old.remove();

  if (!roundsArray || !roundsArray.length) return;

  const width = container.clientWidth;
  const height = container.clientHeight;
  if (!width || !height) return;

  const containerRect = container.getBoundingClientRect();

  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.classList.add("svg-connector-layer");
  svg.setAttribute("width", width);
  svg.setAttribute("height", height);
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.style.position = "absolute";
  svg.style.left = "0";
  svg.style.top = "0";
  svg.style.pointerEvents = "none";

  for (let r = 0; r < roundsArray.length - 1; r++) {
    const roundMatches = roundsArray[r] || [];
    for (let m = 0; m < roundMatches.length; m++) {
      const srcBox = container.querySelector(
        `.match-box[data-round="${r}"][data-match-index="${m}"]`
      );
      if (!srcBox) continue;

      const nextMatchIndex = Math.floor(m / 2);
      const dstBox = container.querySelector(
        `.match-box[data-round="${r + 1}"][data-match-index="${nextMatchIndex}"]`
      );
      if (!dstBox) continue;

      const srcRect = srcBox.getBoundingClientRect();
      const dstRect = dstBox.getBoundingClientRect();

      const x1 = srcRect.right - containerRect.left;
      const y1 = srcRect.top + srcRect.height / 2 - containerRect.top;

      const x2 = dstRect.left - containerRect.left;
      const y2 = dstRect.top + dstRect.height / 2 - containerRect.top;

      const midX = (x1 + x2) / 2;
      const d = `M ${x1} ${y1} L ${midX} ${y1} L ${midX} ${y2} L ${x2} ${y2}`;

      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", d);
      path.setAttribute("stroke", "#4b5563");
      path.setAttribute("stroke-width", "2");
      path.setAttribute("fill", "none");

      svg.appendChild(path);
    }
  }

  container.appendChild(svg);
}

// --- Rankings / standings ------------------------

function getTeamRankings() {
  if (!teams.length) return [];

  const champion = finalsState.champion || null;
  const runnerUp = finalsState.runnerUp || null;
  const championId = champion ? champion.id : null;
  const runnerUpId = runnerUp ? runnerUp.id : null;

  function lossesFor(team) {
    return teamLosses[team.id] || 0;
  }

  const ranked = [];

  if (champion) {
    ranked.push({ team: champion, losses: lossesFor(champion), status: "Champion" });
  }
  if (runnerUp) {
    ranked.push({ team: runnerUp, losses: lossesFor(runnerUp), status: "Runner-up" });
  }

  const others = teams.filter(t => t.id !== championId && t.id !== runnerUpId);

  others.sort((a, b) => {
    const la = lossesFor(a);
    const lb = lossesFor(b);
    if (la !== lb) return la - lb;
    return a.id - b.id;
  });

  others.forEach(team => {
    const l = lossesFor(team);
    let status;
    if (l >= 2) status = "Eliminated";
    else if (l === 1) status = "In losers bracket";
    else status = "In winners bracket";
    ranked.push({ team, losses: l, status });
  });

  return ranked.map((e, idx) => ({ ...e, rank: idx + 1 }));
}

function renderStandings() {
  const panel = document.getElementById("standings-panel");
  if (!panel) return;

  if (!teams.length) {
    panel.textContent = "No teams yet.";
    return;
  }

  const champion = finalsState.champion || null;
  const runnerUp = finalsState.runnerUp || null;
  const rankings = getTeamRankings();

  let html = "";
  html += `<p><strong>Champion:</strong> ${champion ? formatTeamLabel(champion) : "TBD"}</p>`;
  html += `<p><strong>Runner-up:</strong> ${runnerUp ? formatTeamLabel(runnerUp) : "TBD"}</p>`;

  html += "<table><thead><tr><th>Rank</th><th>Team</th><th>Losses</th><th>Status</th></tr></thead><tbody>";

  rankings.forEach(e => {
    html += `<tr><td>${e.rank}</td><td>${formatTeamLabel(e.team)}</td><td>${e.losses}</td><td>${e.status}</td></tr>`;
  });

  html += "</tbody></table>";

  panel.innerHTML = html;
}

// --- Court assignments ---------------------------

function renderCourtAssignments() {
  const tbody = document.querySelector("#court-assignment-table tbody");
  if (!tbody) return;
  tbody.innerHTML = "";

  const active = [];

  winnersBracket.forEach((roundMatches, rIndex) => {
    roundMatches.forEach(m => {
      if (!m || !m.board || m.winner || (!m.team1 && !m.team2)) return;
      active.push({
        board: m.board,
        label: `Winners R${rIndex + 1} M${m.id}`,
        team1: m.team1,
        team2: m.team2
      });
    });
  });

  losersMatches.forEach(m => {
    if (!m || !m.board || m.winner || (!m.team1 && !m.team2)) return;
    active.push({
      board: m.board,
      label: `Losers R${m.round || 1} M${m.id}`,
      team1: m.team1,
      team2: m.team2
    });
  });

  active.sort((a, b) => a.board - b.board);

  active.forEach(row => {
    const tr = document.createElement("tr");
    const tdB = document.createElement("td");
    tdB.textContent = row.board;
    const tdM = document.createElement("td");
    tdM.textContent = row.label;
    const tdT = document.createElement("td");
    const t1 = row.team1 ? formatTeamLabel(row.team1) : "TBD";
    const t2 = row.team2 ? formatTeamLabel(row.team2) : "TBD";
    tdT.textContent = `${t1} vs ${t2}`;
    tr.appendChild(tdB);
    tr.appendChild(tdM);
    tr.appendChild(tdT);
    tbody.appendChild(tr);
  });
}

// --- Display mode & fullscreen -------------------

function toggleDisplayMode() {
  document.body.classList.toggle("display-mode");
}

function requestFullscreenElement(el) {
  if (!el) return;
  if (el.requestFullscreen) {
    el.requestFullscreen();
  } else if (el.webkitRequestFullscreen) {
    el.webkitRequestFullscreen();
  } else if (el.msRequestFullscreen) {
    el.msRequestFullscreen();
  }
}

function fullscreenMysteryOut() {
  const section = document.getElementById("mystery-out-section");
  requestFullscreenElement(section || document.documentElement);
}

function openMysteryOutDisplayTab() {
  const base = window.location.href.split("#")[0];
  const url = `${base}#mystery-display`;
  window.open(url, "_blank");
}

function enterMysteryDisplayOnlyMode() {
  document.body.classList.add("mystery-display-only");
}

// --- Mystery Out ---

function populateMysteryAndFeatSelects() {
  const mysterySelect = document.getElementById("mysteryPlayerSelect");
  const featSelect = document.getElementById("featPlayerSelect");
  const selects = [mysterySelect, featSelect].filter(Boolean);
  if (!selects.length) return;

  selects.forEach(select => {
    select.innerHTML = "";

    if (!players.length) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "No players yet";
      select.appendChild(opt);
      select.disabled = true;
      return;
    }

    select.disabled = false;

    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "Select player…";
    select.appendChild(placeholder);

    players.forEach(p => {
      const opt = document.createElement("option");
      opt.value = String(p.id);
      opt.textContent = formatDisplayName(p);
      select.appendChild(opt);
    });
  });
}

function handleMysteryOutAdd(e) {
  e.preventDefault();

  const playerSelect = document.getElementById("mysteryPlayerSelect");
  const outInput = document.getElementById("mysteryOutNumber");

  const playerId = parseInt(playerSelect.value, 10);
  const outNumber = parseInt(outInput.value, 10);

  if (!playerId) {
    alert("Please select a player.");
    return;
  }
  if (!outNumber || outNumber < 1 || outNumber > 180) {
    alert("Please enter a number between 1 and 180.");
    return;
  }
  if (!possibleOutMap[outNumber]) {
    alert("That number has no possible Master Out.");
    return;
  }

  const existingForNumber = mysteryOutEntries.filter(
    e => e.outNumber === outNumber
  );
  const already = existingForNumber.some(e => e.playerId === playerId);
  if (!already) {
    mysteryOutEntries.push({
      id: Date.now(),
      playerId,
      outNumber,
      timestamp: new Date().toISOString()
    });
  }

  playerSelect.value = "";
  outInput.value = "";

  renderMysteryOutBoard();
  persistTournamentStateSilent();
}

function renderMysteryOutBoard() {
  const bodies = [];
  for (let i = 1; i <= 6; i++) {
    const el = document.getElementById(`mystery-out-table-${i}`);
    if (!el) return;
    el.innerHTML = "";
    bodies.push(el);
  }

  const grouped = new Map();
  mysteryOutEntries.forEach(entry => {
    const key = entry.outNumber;
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(entry);
  });

  for (let n = 1; n <= 180; n++) {
    const entries = grouped.get(n) || [];
    const isPossible = !!possibleOutMap[n];

    const tr = document.createElement("tr");

    const tdNum = document.createElement("td");
    tdNum.textContent = n;

    const tdFirst = document.createElement("td");
    const tdOthers = document.createElement("td");

    if (!isPossible) {
      tdFirst.textContent = "No Out";
      tdOthers.textContent = "-";
      tdFirst.classList.add("no-out");
      tdNum.classList.add("no-out");
    } else if (!entries.length) {
      tdFirst.textContent = "";
      tdOthers.textContent = "-";

      tdFirst.classList.add("clickable");
      tdNum.classList.add("clickable");

      const handler = () => showMysteryPlayerDropdown(n, tdFirst);
      tdNum.addEventListener("click", handler);
      tdFirst.addEventListener("click", handler);
    } else {
      const first = entries[0];
      const firstPlayer = getPlayerById(first.playerId);
      tdFirst.textContent = firstPlayer
        ? formatDisplayName(firstPlayer)
        : "Unknown";

      if (entries.length > 1) {
        const span = document.createElement("span");
        span.textContent = `${entries.length - 1} more`;
        const names = entries
          .slice(1)
          .map(e => {
            const p = getPlayerById(e.playerId);
            return p ? formatDisplayName(p) : "Unknown";
          })
          .join(", ");
        span.title = names;
        span.className = "more-names";
        tdOthers.appendChild(span);
      } else {
        tdOthers.textContent = "-";
      }

      tdFirst.classList.add("clickable");
      tdNum.classList.add("clickable");

      const handler = () => showMysteryPlayerDropdown(n, tdFirst);
      tdNum.addEventListener("click", handler);
      tdFirst.addEventListener("click", handler);
    }

    tr.appendChild(tdNum);
    tr.appendChild(tdFirst);
    tr.appendChild(tdOthers);

    // 6 columns × 30 rows
    const colIndex = Math.floor((n - 1) / 30); // 0..5
    const targetBody = bodies[colIndex] || bodies[0];
    targetBody.appendChild(tr);
  }
}

function showMysteryPlayerDropdown(outNumber, cell) {
  if (!players.length) {
    alert("No players available yet.");
    return;
  }

  const existingSelect = cell.querySelector("select");
  if (existingSelect) return;

  cell.innerHTML = "";

  const select = document.createElement("select");
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = "Select player…";
  select.appendChild(placeholder);

  players.forEach(p => {
    const opt = document.createElement("option");
    opt.value = String(p.id);
    opt.textContent = formatDisplayName(p);
    select.appendChild(opt);
  });

  select.addEventListener("change", () => {
    const playerId = parseInt(select.value, 10);
    if (!playerId) return;

    const player = getPlayerById(playerId);
    if (!player) {
      alert("Player not found.");
      return;
    }

    const existingForNumber = mysteryOutEntries.filter(
      e => e.outNumber === outNumber
    );
    const already = existingForNumber.some(e => e.playerId === playerId);
    if (!already) {
      mysteryOutEntries.push({
        id: Date.now(),
        playerId,
        outNumber,
        timestamp: new Date().toISOString()
      });
    }

    renderMysteryOutBoard();
    persistTournamentStateSilent();
  });

  cell.appendChild(select);
  select.focus();
}

// --- Big Hits (Special Shots) ---

function handleAddSpecialShot(e) {
  e.preventDefault();

  const playerSelect = document.getElementById("featPlayerSelect");
  const typeSelect = document.getElementById("featTypeSelect");

  if (!playerSelect || !typeSelect) return;

  const playerId = parseInt(playerSelect.value, 10);
  const shotType = typeSelect.value;

  if (!playerId) {
    alert("Please select a player.");
    return;
  }
  if (!shotType) {
    alert("Please select a Big Hit type.");
    return;
  }

  specialShots.push({
    id: Date.now(),
    playerId,
    type: shotType,
    timestamp: new Date().toISOString()
  });

  playerSelect.value = "";
  typeSelect.value = "";

  renderSpecialShots();
  persistTournamentStateSilent();
}

function renderSpecialShots() {
  const container = document.getElementById("special-shots-list");
  if (!container) return;

  container.innerHTML = "";

  if (!specialShots.length) {
    container.textContent = "No Big Hits recorded yet.";
    return;
  }

  const ul = document.createElement("ul");
  specialShots.forEach(shot => {
    const p = getPlayerById(shot.playerId);
    const li = document.createElement("li");
    li.textContent = `${shot.type}: ${p ? formatDisplayName(p) : "Unknown"}`;
    ul.appendChild(li);
  });
  container.appendChild(ul);
}

// --- Payouts -------------------------------------

function handleCalculatePayouts() {
  const buyIn = parseFloat(document.getElementById("buy-in").value || "0");
  if (!buyIn || buyIn <= 0) {
    alert("Enter a valid buy-in per player.");
    return;
  }

  const totalPlayers = players.length;
  const totalPot = buyIn * totalPlayers;
  document.getElementById("total-pot").textContent = `$${totalPot.toFixed(2)}`;

  const femaleCount = players.filter(p => p.gender === "F").length;
  const threshold = parseInt(
    document.getElementById("honey-pot-threshold").value || "4",
    10
  );
  const honeyActive = femaleCount >= threshold;
  const honeyAmount = honeyActive ? 10 * 2 : 0; // 2×$10
  document.getElementById("honey-pot-amount").textContent = honeyActive
    ? `$${honeyAmount.toFixed(2)} (active)`
    : "$0.00 (inactive)";

  const potAfterHoney = totalPot - honeyAmount;

  const moPercent = parseFloat(
    document.getElementById("mo-percent").value || "10"
  );
  const firstPercent = parseFloat(
    document.getElementById("first-percent").value || "50"
  );
  const secondPercent = parseFloat(
    document.getElementById("second-percent").value || "30"
  );
  const thirdPercent = parseFloat(
    document.getElementById("third-percent").value || "10"
  );
  const fourthPercent = parseFloat(
    document.getElementById("fourth-percent").value || "0"
  );
  const fifthPercent = parseFloat(
    document.getElementById("fifth-percent").value || "0"
  );
  const sixthPercent = parseFloat(
    document.getElementById("sixth-percent").value || "0"
  );
  const teamOutPercent = parseFloat(
    document.getElementById("teamout-percent").value || "0"
  );

  const totalPercent =
    moPercent +
    firstPercent +
    secondPercent +
    thirdPercent +
    fourthPercent +
    fifthPercent +
    sixthPercent +
    teamOutPercent;

  if (totalPercent < 99.5 || totalPercent > 100.5) {
    alert(
      `Total payout percentages (including Mystery Out & Team Out) must be about 100%. (Currently ${totalPercent}%)`
    );
    return;
  }

  const moAmount = potAfterHoney * (moPercent / 100);
  const firstAmount = potAfterHoney * (firstPercent / 100);
  const secondAmount = potAfterHoney * (secondPercent / 100);
  const thirdAmount = potAfterHoney * (thirdPercent / 100);
  const fourthAmount = potAfterHoney * (fourthPercent / 100);
  const fifthAmount = potAfterHoney * (fifthPercent / 100);
  const sixthAmount = potAfterHoney * (sixthPercent / 100);
  const teamOutAmount = potAfterHoney * (teamOutPercent / 100);

  document.getElementById("mo-amount").textContent = `$${moAmount.toFixed(2)}`;
  document.getElementById("first-amount").textContent = `$${firstAmount.toFixed(
    2
  )}`;
  document.getElementById("second-amount").textContent = `$${secondAmount.toFixed(
    2
  )}`;
  document.getElementById("third-amount").textContent = `$${thirdAmount.toFixed(
    2
  )}`;
  document.getElementById("fourth-amount").textContent = `$${fourthAmount.toFixed(
    2
  )}`;
  document.getElementById("fifth-amount").textContent = `$${fifthAmount.toFixed(
    2
  )}`;
  document.getElementById("sixth-amount").textContent = `$${sixthAmount.toFixed(
    2
  )}`;
  document.getElementById("teamout-amount").textContent = `$${teamOutAmount.toFixed(
    2
  )}`;

  const champion = finalsState.champion || null;
  const runnerUp = finalsState.runnerUp || null;
  const rankings = getTeamRankings();

  const thirdEntry = rankings.find(r => r.rank === 3);
  const fourthEntry = rankings.find(r => r.rank === 4);
  const fifthEntry = rankings.find(r => r.rank === 5);
  const sixthEntry = rankings.find(r => r.rank === 6);

  document.getElementById("payout-champion").textContent = champion
    ? `${formatTeamLabel(champion)} - $${firstAmount.toFixed(2)}`
    : "TBD";
  document.getElementById("payout-second").textContent = runnerUp
    ? `${formatTeamLabel(runnerUp)} - $${secondAmount.toFixed(2)}`
    : "TBD";
  document.getElementById("payout-third").textContent = thirdEntry
    ? `${formatTeamLabel(thirdEntry.team)} - $${thirdAmount.toFixed(2)}`
    : "TBD";
  document.getElementById("payout-fourth").textContent = fourthEntry
    ? `${formatTeamLabel(fourthEntry.team)} - $${fourthAmount.toFixed(2)}`
    : "TBD";
  document.getElementById("payout-fifth").textContent = fifthEntry
    ? `${formatTeamLabel(fifthEntry.team)} - $${fifthAmount.toFixed(2)}`
    : "TBD";
  document.getElementById("payout-sixth").textContent = sixthEntry
    ? `${formatTeamLabel(sixthEntry.team)} - $${sixthAmount.toFixed(2)}`
    : "TBD";

  const firstOutEntry = rankings.find(r => r.losses >= 2);
  if (firstOutEntry && teamOutAmount > 0) {
    document.getElementById(
      "payout-teamout"
    ).textContent = `${formatTeamLabel(
      firstOutEntry.team
    )} - $${teamOutAmount.toFixed(2)} (First out)`;
  } else if (teamOutAmount > 0) {
    document.getElementById("payout-teamout").textContent = "TBD";
  } else {
    document.getElementById("payout-teamout").textContent = "N/A";
  }

  const info = document.getElementById("payouts-info");
  info.textContent = `Female players: ${femaleCount}. Honey pot threshold: ${threshold}.`;
}

// --- Save / Load tournament + cross-tab sync -----

function collectTournamentState() {
  return {
    players,
    teams,
    matches,
    winnersBracket,
    losersMatches,
    losersWaitingQueue,
    teamLosses,
    finalsState,
    mysteryOutEntries,
    specialShots,
    tournamentLocked
  };
}

function applyTournamentState(state) {
  players = state.players || [];
  teams = state.teams || [];
  matches = state.matches || [];
  winnersBracket = state.winnersBracket || [];
  losersMatches = state.losersMatches || [];
  losersWaitingQueue = state.losersWaitingQueue || [];
  teamLosses = state.teamLosses || {};
  finalsState =
    state.finalsState || {
      match1Winner: null,
      match2Winner: null,
      champion: null,
      runnerUp: null
    };
  mysteryOutEntries = state.mysteryOutEntries || [];
  specialShots = state.specialShots || [];
  tournamentLocked = !!state.tournamentLocked;
}

// silent persistence, no alerts (used on every change)
function persistTournamentStateSilent() {
  try {
    const state = collectTournamentState();
    localStorage.setItem(TOURNAMENT_STATE_KEY, JSON.stringify(state));
  } catch (e) {
    console.error("Failed to persist tournament state", e);
  }
}

// helper for display tab to auto-load once from storage
function autoSyncFromStorageOnce() {
  const data = localStorage.getItem(TOURNAMENT_STATE_KEY);
  if (!data) return;
  try {
    const state = JSON.parse(data);
    applyTournamentState(state);
    rerenderAll();
  } catch (e) {
    console.error("Failed to auto-load tournament state for display tab", e);
  }
}

function saveTournamentState() {
  try {
    persistTournamentStateSilent();
    alert("Tournament saved in this browser.");
  } catch (e) {
    console.error(e);
    alert("Failed to save tournament.");
  }
}

function loadTournamentState() {
  const data = localStorage.getItem(TOURNAMENT_STATE_KEY);
  if (!data) {
    alert("No saved tournament found.");
    return;
  }
  try {
    const state = JSON.parse(data);
    applyTournamentState(state);
    rerenderAll();
    alert("Tournament loaded.");
  } catch (e) {
    console.error(e);
    alert("Failed to load tournament.");
  }
}

// --- View mode helper ----------------------------

function applyBracketViewMode() {
  if (bracketViewMode === "knockout") {
    document.body.classList.add("mode-knockout");
  } else {
    document.body.classList.remove("mode-knockout");
  }
}

// --- Rerender helper -----------------------------

function rerenderAll() {
  renderPlayers();
  renderTeams();
  renderMatches();
  renderWinnersBracket();
  renderLosersBracket();
  renderFinalsSection();
  renderMysteryOutBoard();
  populateManualTeamSelects();
  populateMysteryAndFeatSelects();
  renderSpecialShots();
  renderStandings();
  renderSummary();
  renderCourtAssignments();
  updateLockedUI();
  applyBracketViewMode();
}
