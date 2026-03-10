import {
  GRID_SIZE,
  DIRECTIONS,
  advanceState,
  createInitialState,
  directionFromKey,
  positionsEqual,
  queueDirection,
  togglePause,
} from "./legacy-grid-logic.js";

const TICK_MS = 140;

const boardElement = document.querySelector("[data-board]");
const scoreElement = document.querySelector("[data-score]");
const statusElement = document.querySelector("[data-status]");
const restartButtons = document.querySelectorAll("[data-restart]");
const pauseButton = document.querySelector("[data-pause]");
const directionButtons = document.querySelectorAll("[data-direction]");

let state = createInitialState({ gridSize: GRID_SIZE });
let tickHandle = null;

createBoard(boardElement, state.gridSize);
render();
startLoop();

window.addEventListener("keydown", (event) => {
  if (event.key === " ") {
    event.preventDefault();
    state = togglePause(state);
    render();
    return;
  }

  const direction = directionFromKey(event.key);
  if (!direction) {
    return;
  }

  event.preventDefault();

  if (state.status === "gameOver") {
    return;
  }

  state = queueDirection(state, direction);
});

restartButtons.forEach((button) => {
  button.addEventListener("click", () => {
    state = createInitialState({ gridSize: GRID_SIZE });
    render();
  });
});

pauseButton.addEventListener("click", () => {
  state = togglePause(state);
  render();
});

directionButtons.forEach((button) => {
  button.addEventListener("click", () => {
    const directionName = button.getAttribute("data-direction");
    state = queueDirection(state, DIRECTIONS[directionName]);
  });
});

function startLoop() {
  tickHandle = window.setInterval(() => {
    state = advanceState(state);
    render();
  }, TICK_MS);
}

function createBoard(container, gridSize) {
  const fragment = document.createDocumentFragment();
  container.style.setProperty("--grid-size", String(gridSize));

  for (let index = 0; index < gridSize * gridSize; index += 1) {
    const cell = document.createElement("div");
    cell.className = "board__cell";
    fragment.appendChild(cell);
  }

  container.replaceChildren(fragment);
}

function render() {
  const cells = boardElement.children;

  for (const cell of cells) {
    cell.className = "board__cell";
  }

  state.snake.forEach((segment, index) => {
    const cell = getCell(segment.x, segment.y);
    cell.classList.add(index === 0 ? "board__cell--head" : "board__cell--snake");
  });

  if (state.food) {
    getCell(state.food.x, state.food.y).classList.add("board__cell--food");
  }

  scoreElement.textContent = String(state.score);
  statusElement.textContent = getStatusText(state.status);
  pauseButton.textContent = state.status === "paused" ? "Resume" : "Pause";
  pauseButton.disabled = state.status === "gameOver";
}

function getCell(x, y) {
  return boardElement.children[y * state.gridSize + x];
}

function getStatusText(status) {
  if (status === "paused") {
    return "Paused";
  }
  if (status === "gameOver") {
    return "Game over";
  }
  if (!state.food) {
    return "Board cleared";
  }

  return positionsEqual(state.snake[0], state.food) ? "Growing" : "Running";
}

window.addEventListener("beforeunload", () => {
  if (tickHandle !== null) {
    window.clearInterval(tickHandle);
  }
});

