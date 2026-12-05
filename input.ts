/** Keyboard / mouse state with pointer lock. */
export class Input {
  keys = new Set<string>();
  pressed = new Set<string>();
  mouseDX = 0;
  mouseDY = 0;
  wheel = 0;
  locked = false;
  firing = false;
  rightFiring = false;
  /** Fresh left-click this frame (for semi-automatic weapons). */
  firePressed = false;
  private canvas: HTMLCanvasElement;
  private justClicked = false;
  sensitivity = 1;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;

    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      const code = e.code;
      if (
        ['Space', 'Tab', 'KeyE', 'KeyQ', 'KeyF', 'KeyR', 'KeyC', 'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'KeyG', 'KeyB', 'KeyV'].includes(code)
      )
        e.preventDefault();
      this.keys.add(code);
      this.pressed.add(code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.firing = false;
      this.rightFiring = false;
    });

    canvas.addEventListener('mousedown', (e) => {
      if (!this.locked && (e.button === 0 || e.button === 2)) {
        this.justClicked = true;
        return;
      }
      if (e.button === 0) {
        this.firing = true;
        this.firePressed = true;
      }
      if (e.button === 2) this.rightFiring = true;
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.firing = false;
      if (e.button === 2) this.rightFiring = false;
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      this.mouseDX += e.movementX;
      this.mouseDY += e.movementY;
    });
    canvas.addEventListener(
      'wheel',
      (e) => {
        this.wheel += Math.sign(e.deltaY);
        e.preventDefault();
      },
      { passive: false },
    );
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.canvas;
      if (!this.locked) {
        this.firing = false;
        this.rightFiring = false;
      }
    });
  }

  lock() {
    if (!this.locked) {
      const p = this.canvas.requestPointerLock?.();
      if (p && typeof (p as Promise<void>).catch === 'function') (p as Promise<void>).catch(() => {});
    }
  }

  unlock() {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  consumeClick(): boolean {
    const c = this.justClicked;
    this.justClicked = false;
    return c;
  }

  down(code: string) {
    return this.keys.has(code);
  }

  hit(code: string) {
    return this.pressed.has(code);
  }

  endFrame() {
    this.pressed.clear();
    this.mouseDX = 0;
    this.mouseDY = 0;
    this.wheel = 0;
    this.justClicked = false;
    this.firePressed = false;
  }
}
