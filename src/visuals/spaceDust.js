import * as THREE from 'three';

/**
 * Local Space Dust / Velocity Streaks System
 * Renders a localized volume of particles around the player's craft that streak
 * along the velocity vector, providing immediate, high-fidelity optical flow velocity cues.
 */
export class SpaceDust {
  /**
   * @param {THREE.Scene} scene
   * @param {number} count Number of particles
   * @param {number} volumeRadius Half-size of the wrapping box around the ship
   * @param {number} referenceSpeed Speed at which streaks reach full opacity
   */
  constructor(scene, count = 800, volumeRadius = 45.0, referenceSpeed = 150) {
    this.scene = scene;
    this.referenceSpeed = referenceSpeed;
    // Streak length per unit of speed, scaled with the volume so a smaller ship gets shorter streaks
    this.speedScale = (volumeRadius / 45.0) * (150 / referenceSpeed);
    this.maxCount = Math.max(1200, count);
    this.activeCount = count;
    this.volumeRadius = volumeRadius;

    // Local coordinates stored in world space around current anchor
    this.particlePositions = new Float32Array(this.maxCount * 3);
    // Line segments: 2 vertices per line (Head and Tail) = count * 2 * 3 floats
    this.linePositions = new Float32Array(this.maxCount * 6);
    this.lineColors = new Float32Array(this.maxCount * 6);

    const baseColor = new THREE.Color(0x70d8ff); // Electric Cyan
    const boostColor = new THREE.Color(0xffffff); // Brilliant White

    // Initialize random positions within the bounding volume
    for (let i = 0; i < this.maxCount; i++) {
      const x = (Math.random() - 0.5) * volumeRadius * 2.0;
      const y = (Math.random() - 0.5) * volumeRadius * 2.0;
      const z = (Math.random() - 0.5) * volumeRadius * 2.0;

      this.particlePositions[i * 3] = x;
      this.particlePositions[i * 3 + 1] = y;
      this.particlePositions[i * 3 + 2] = z;

      // Line Head (V0)
      this.linePositions[i * 6] = x;
      this.linePositions[i * 6 + 1] = y;
      this.linePositions[i * 6 + 2] = z;

      // Line Tail (V1)
      this.linePositions[i * 6 + 3] = x;
      this.linePositions[i * 6 + 4] = y;
      this.linePositions[i * 6 + 5] = z;

      // Head Color (slightly brighter)
      this.lineColors[i * 6] = baseColor.r;
      this.lineColors[i * 6 + 1] = baseColor.g;
      this.lineColors[i * 6 + 2] = baseColor.b;

      // Tail Color (soft fade)
      this.lineColors[i * 6 + 3] = baseColor.r * 0.25;
      this.lineColors[i * 6 + 4] = baseColor.g * 0.25;
      this.lineColors[i * 6 + 5] = baseColor.b * 0.25;
    }

    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.linePositions, 3));
    this.geometry.setAttribute('color', new THREE.BufferAttribute(this.lineColors, 3));
    this.geometry.setDrawRange(0, this.activeCount * 2);

    this.material = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.75,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.lines = new THREE.LineSegments(this.geometry, this.material);
    this.lines.name = 'SpaceDustStreaks';
    this.lines.frustumCulled = false;

    if (this.scene) {
      this.scene.add(this.lines);
    }

    this._tempV = new THREE.Vector3();
    this._streakV = new THREE.Vector3();
    this._lastShipPos = new THREE.Vector3(Infinity, Infinity, Infinity);
    this._lastSpeed = -1;
    this._lastBoosting = false;
  }

  get count() {
    return this.activeCount;
  }

  setCount(newCount) {
    this.activeCount = THREE.MathUtils.clamp(newCount, 50, this.maxCount);
    if (this.geometry) {
      this.geometry.setDrawRange(0, this.activeCount * 2);
    }
  }

  /**
   * Updates dust positions and streak lengths based on player position and velocity.
   * @param {THREE.Vector3} shipPosition - World position of the player's craft
   * @param {THREE.Vector3} shipVelocity - Current velocity vector of the player's craft
   * @param {boolean} isBoosting - Whether afterburner boost is engaged
   * @param {number} delta - Frame delta time
   */
  update(shipPosition, shipVelocity, isBoosting = false, delta = 0.016) {
    if (!shipPosition || !this.lines) return;

    const speed = shipVelocity ? shipVelocity.length() : 0;
    const sx = shipPosition.x;
    const sy = shipPosition.y;
    const sz = shipPosition.z;

    const rad = this.volumeRadius;
    const diameter = rad * 2.0;

    // Calculate streak elongation factor
    // At rest: very short dot (~0.05u). At 150u/s: ~1.2u. At 450u/s boost: ~4.5u.
    // Streak length grows with speed but is capped so cruise-drive speeds don't fill the screen
    const streakLengthFactor = isBoosting ? 0.016 : 0.009;
    const streakLength = Math.min(speed * streakLengthFactor * this.speedScale, this.volumeRadius * 0.18);
    const inv = speed > 1e-6 ? streakLength / speed : 0;
    const vx = shipVelocity ? shipVelocity.x * inv : 0;
    const vy = shipVelocity ? shipVelocity.y * inv : 0;
    const vz = shipVelocity ? shipVelocity.z * inv : 0;

    // Boost opacity and color intensity
    this.material.opacity = isBoosting ? 0.95 : THREE.MathUtils.lerp(0.35, 0.75, Math.min(1.0, speed / this.referenceSpeed));

    // When ship is stationary and motionless, skip re-wrapping and re-uploading the 1,000-particle buffer
    const distSq = this._lastShipPos.distanceToSquared(shipPosition);
    if (distSq < 1e-6 && speed < 1e-4 && Math.abs(speed - this._lastSpeed) < 1e-4 && isBoosting === this._lastBoosting) {
      return;
    }
    this._lastShipPos.copy(shipPosition);
    this._lastSpeed = speed;
    this._lastBoosting = isBoosting;

    const pos = this.linePositions;
    const pPos = this.particlePositions;

    for (let i = 0; i < this.count; i++) {
      const idx3 = i * 3;
      const idx6 = i * 6;

      let px = pPos[idx3];
      let py = pPos[idx3 + 1];
      let pz = pPos[idx3 + 2];

      // Wrap particles inside bounding volume centered on ship
      let dx = px - sx;
      let dy = py - sy;
      let dz = pz - sz;

      if (dx > rad) px -= diameter;
      else if (dx < -rad) px += diameter;

      if (dy > rad) py -= diameter;
      else if (dy < -rad) py += diameter;

      if (dz > rad) pz -= diameter;
      else if (dz < -rad) pz += diameter;

      // Store updated particle position
      pPos[idx3] = px;
      pPos[idx3 + 1] = py;
      pPos[idx3 + 2] = pz;

      // Line Head (at particle position)
      pos[idx6] = px;
      pos[idx6 + 1] = py;
      pos[idx6 + 2] = pz;

      // Line Tail (lagging behind along -velocity)
      pos[idx6 + 3] = px - vx;
      pos[idx6 + 4] = py - vy;
      pos[idx6 + 5] = pz - vz;
    }

    this.geometry.attributes.position.needsUpdate = true;
  }

  dispose() {
    if (this.scene && this.lines) {
      this.scene.remove(this.lines);
    }
    if (this.geometry) this.geometry.dispose();
    if (this.material) this.material.dispose();
  }
}

export default SpaceDust;
