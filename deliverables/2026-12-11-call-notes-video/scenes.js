// Screenshot walkthrough: show(id,label) swaps the frame; rings target hotspot divs (#a1-title etc).
const pulse = p => p.evaluate(() => { const c = document.getElementById('vx-cur'); c.classList.remove('click'); void c.offsetWidth; c.classList.add('click'); });
const show = (p, id, label) => p.evaluate(([i, l]) => window.show(i, l), [id, label]);
module.exports = [
  // 1. Hello
  async ({ p, card, sleep, msLeft }) => {
    await sleep(Math.max(0, msLeft() - 1600));
    await show(p, 'a1', 'In Allo');
    await card(null, false);
  },
  // 2. Allo writes the summary
  async ({ p, ring, unring, point, sleep }) => {
    await point(p.locator('#a1-title'), false);
    await ring(p.locator('#a1-title'), 'r1');
    await sleep(4200);
    await unring('r1');
    await show(p, 'a2', 'In Allo');
    await sleep(700);
    await point(p.locator('#a2-details'), false);
    await ring(p.locator('#a2-details'), 'r1');
  },
  // 3. It shows up in Streak
  async ({ p, ring, unring, point, sleep }) => {
    await unring('r1');
    await show(p, 's1', 'In Streak (inside Gmail)');
    await sleep(3200);
    await point(p.locator('#s1-call'), false);
    await ring(p.locator('#s1-call'), 'r1');
    await sleep(2400);
    await unring('r1');
    await show(p, 's2', 'In Streak (inside Gmail)');
    await sleep(500);
    await ring(p.locator('#s2-note'), 'r1');
  },
  // 4. Summary and recording
  async ({ p, ring, unring, point, sleep }) => {
    await unring('r1');
    await point(p.locator('#s2-title'), false);
    await ring(p.locator('#s2-title'), 'r1');
    await sleep(1800);
    await unring('r1');
    await show(p, 's3', 'In Streak (inside Gmail)');
    await sleep(400);
    await point(p.locator('#s3-rec'), false);
    await ring(p.locator('#s3-rec'), 'r1');
  },
  // 5. New callers (card)
  async ({ card, unring }) => {
    await unring('r1');
    await card({ heading: 'New callers get their own box', lines: ['Named "Phone lead" in the New Pipeline', 'With a task to call them back', 'Spam? Just delete the box.'] });
  },
  // 6. Your own note, free
  async ({ p, card, ring, unring, point, sleep }) => {
    await show(p, 's1', 'In Streak (inside Gmail)');
    await card(null, false);
    await sleep(700);
    await point(p.locator('#s1-comment'), false); await pulse(p);
    await ring(p.locator('#s1-comment'), 'r1');
    await sleep(1200);
    await show(p, 's4', 'In Streak (inside Gmail)');
    await sleep(1500);
    await unring('r1');
    await point(p.locator('#s4-send'), false); await pulse(p);
    await ring(p.locator('#s4-send'), 'r1', 8);
  },
  // 7. AI buttons cost credits
  async ({ p, ring, unring, point, sleep }) => {
    await unring('r1');
    await show(p, 's1', 'In Streak (inside Gmail)');
    await sleep(1800);
    await point(p.locator('#s1-ask'), false);
    await ring(p.locator('#s1-ask'), 'r1');
    await sleep(900);
    await ring(p.locator('#s1-summary'), 'r2');
    await sleep(900);
    await ring(p.locator('#s1-autofill'), 'r3');
  },
  // 8. Close
  async ({ card, unring, sleep }) => {
    await sleep(600);
    await unring('r1'); await unring('r2'); await unring('r3');
    await card({ heading: 'Questions?', lines: ['Call or text Ty'], small: 'Approachable Intelligence' });
  },
];
