export const GRID_SIZE = 16;

export const DIRECTIONS = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

export function createInitialState(options = {}) {
  const gridSize = options.gridSize ?? GRID_SIZE;
  const rng = options.rng ?? Math.random;
  const center = Math.floor(gridSize / 2);
  const snake = [
    { x: center, y: center },
    { x: center - 1, y: center },
    { x: center - 2, y: center },
  ];

  return {
    gridSize,
    snake,
    direction: DIRECTIONS.right,
    nextDirection: DIRECTIONS.right,
    food: getRandomOpenCell(snake, gridSize, rng),
    score: 0,
    status: "running",
  };
}

export function queueDirection(state, direction) {
  if (state.status === "gameOver" || !direction) {
    return state;
  }

  if (isOppositeDirection(state.direction, direction) && state.snake.length > 1) {
    return state;
  }

  return {
    ...state,
    nextDirection: direction,
  };
}

export function togglePause(state) {
  if (state.status === "gameOver") {
    return state;
  }

  return {
    ...state,
    status: state.status === "paused" ? "running" : "paused",
  };
}

export function advanceState(state, rng = Math.random) {
  if (state.status !== "running") {
    return state;
  }

  const direction = isOppositeDirection(state.direction, state.nextDirection) && state.snake.length > 1
    ? state.direction
    : state.nextDirection;
  const nextHead = {
    x: state.snake[0].x + direction.x,
    y: state.snake[0].y + direction.y,
  };

  if (isOutOfBounds(nextHead, state.gridSize)) {
    return {
      ...state,
      direction,
      nextDirection: direction,
      status: "gameOver",
    };
  }

  const isEating = positionsEqual(nextHead, state.food);
  const nextSnake = [nextHead, ...state.snake];

  if (!isEating) {
    nextSnake.pop();
  }

  if (hasSelfCollision(nextSnake)) {
    return {
      ...state,
      direction,
      nextDirection: direction,
      status: "gameOver",
    };
  }

  const nextFood = isEating ? getRandomOpenCell(nextSnake, state.gridSize, rng) : state.food;

  return {
    ...state,
    snake: nextSnake,
    direction,
    nextDirection: direction,
    food: nextFood,
    score: state.score + (isEating ? 1 : 0),
  };
}

export function getRandomOpenCell(snake, gridSize, rng = Math.random) {
  const occupied = new Set(snake.map(toKey));
  const openCells = [];

  for (let y = 0; y < gridSize; y += 1) {
    for (let x = 0; x < gridSize; x += 1) {
      const cell = { x, y };
      if (!occupied.has(toKey(cell))) {
        openCells.push(cell);
      }
    }
  }

  if (openCells.length === 0) {
    return null;
  }

  const index = Math.floor(rng() * openCells.length);
  return openCells[index];
}

export function hasSelfCollision(snake) {
  const headKey = toKey(snake[0]);
  for (let index = 1; index < snake.length; index += 1) {
    if (toKey(snake[index]) === headKey) {
      return true;
    }
  }

  return false;
}

export function isOutOfBounds(position, gridSize) {
  return position.x < 0 || position.y < 0 || position.x >= gridSize || position.y >= gridSize;
}

export function isOppositeDirection(current, next) {
  return current.x + next.x === 0 && current.y + next.y === 0;
}

export function positionsEqual(a, b) {
  return Boolean(a) && Boolean(b) && a.x === b.x && a.y === b.y;
}

export function directionFromKey(key) {
  const normalizedKey = key.toLowerCase();
  if (normalizedKey === "arrowup" || normalizedKey === "w") {
    return DIRECTIONS.up;
  }
  if (normalizedKey === "arrowdown" || normalizedKey === "s") {
    return DIRECTIONS.down;
  }
  if (normalizedKey === "arrowleft" || normalizedKey === "a") {
    return DIRECTIONS.left;
  }
  if (normalizedKey === "arrowright" || normalizedKey === "d") {
    return DIRECTIONS.right;
  }

  return null;
}

function toKey(position) {
  return `${position.x},${position.y}`;
}
