/**
 * Standards a pack can tag its work with (docs/mission-packs.md, "Standards"):
 * each framework's codes, so the pack checker can refuse a code that does
 * not exist, offline. Only codes and short names are kept here, never the
 * framework's own statements, which belong to its publisher.
 */

/**
 * AP Computer Science Principles as redesigned for fall 2027 (College
 * Board, Preview Revised Course Framework, posted November 2026, pages 8
 * and 9 for the practices). A learning objective is unit.topic.letter
 * (4.5.B); its essential knowledge statements are numbered from 1
 * (4.5.B.3), and `objectives` gives how many each has.
 */
const AP_CSP_2027 = {
  name: 'AP Computer Science Principles (fall 2027)',
  source: 'College Board, AP Computer Science Principles Preview Revised Course Framework, November 2026',
  topics: {
    '1.1': 'Purpose and Behavior',
    '1.2': 'Benefits of Collaboration',
    '1.3': 'Responsible AI and Human Decision Making',
    '1.4': 'Binary Representation',
    '1.5': 'Sequencing',
    '1.6': 'Variables',
    '1.7': 'Mathematical Expressions',
    '2.1': 'Program Design and Development',
    '2.2': 'Boolean Expressions',
    '2.3': 'Selection',
    '2.4': 'Iteration',
    '2.5': 'Algorithm Development',
    '2.6': 'Errors',
    '3.1': 'Lists',
    '3.2': 'Procedures',
    '3.3': 'Using Existing Code and Libraries',
    '4.1': 'The Internet',
    '4.2': 'Effects of Technology',
    '4.3': 'Privacy and Security',
    '4.4': 'Data Analysis',
    '4.5': 'AI Algorithm Development',
    '4.6': 'Ethics and Effects of AI',
    '4.7': 'Machine Learning',
    '5.1': 'Hardware',
    '5.2': 'Software',
    '5.3': 'Troubleshooting',
    '5.4': 'Emerging Technology',
    '5.5': 'Career Exploration',
  },
  objectives: {
    '1.1.A': 7, '1.1.B': 7, '1.2.A': 5, '1.2.B': 4, '1.3.A': 10, '1.3.B': 6, '1.4.A': 4, '1.4.B': 4,
    '1.5.A': 4, '1.5.B': 8, '1.6.A': 7, '1.6.B': 6, '1.6.C': 7, '1.7.A': 8, '1.7.B': 4,
    '2.1.A': 7, '2.1.B': 6, '2.1.C': 6, '2.1.D': 8, '2.2.A': 4, '2.2.B': 3, '2.2.C': 4, '2.3.A': 3,
    '2.3.B': 7, '2.3.C': 3, '2.4.A': 4, '2.4.B': 8, '2.5.A': 6, '2.5.B': 7, '2.6.A': 10, '2.6.B': 5,
    '3.1.A': 9, '3.1.B': 9, '3.1.C': 7, '3.1.D': 5, '3.2.A': 9, '3.2.B': 6, '3.2.C': 8, '3.3.A': 7,
    '4.1.A': 5, '4.1.B': 8, '4.1.C': 8, '4.2.A': 4, '4.2.B': 7, '4.3.A': 8, '4.3.B': 10, '4.3.C': 8,
    '4.4.A': 9, '4.4.B': 6, '4.4.C': 4, '4.5.A': 5, '4.5.B': 6, '4.6.A': 7, '4.6.B': 9, '4.7.A': 8, '4.7.B': 4,
    '5.1.A': 10, '5.1.B': 4, '5.2.A': 5, '5.3.A': 8, '5.4.A': 6, '5.5.A': 4,
  },
  practices: {
    1: 'Design Code',
    2: 'Develop Code',
    3: 'Analyze Code',
    4: 'Document Code and Computing Systems',
    5: 'Use Computers Responsibly',
  },
  skills: ['1.A', '1.B', '1.C', '1.D', '2.A', '2.B', '2.C', '3.A', '3.B', '3.C', '3.D', '3.E', '3.F', '4.A', '4.B', '4.C', '4.D', '5.A', '5.B', '5.C', '5.D', '5.E'],
}

/** The frameworks a pack may name, by the name it uses. */
export const FRAMEWORKS = { 'AP-CSP-2027': AP_CSP_2027 }

/** How well a piece of work teaches what it is tagged with, strongest first. */
export const FITS = ['direct', 'partial', 'lab']

/**
 * What a mission covers: every learning objective its objectives, journeys,
 * quizzes and questions are tagged with, and its own tags, each once with
 * the strongest fit any of them has. [{ framework, lo, fit }], in the order
 * first met.
 */
export function missionStandards(mission) {
  const best = new Map()
  const add = (tags) => {
    for (const t of tags ?? []) {
      const key = `${t.framework} ${t.lo}`
      const had = best.get(key)
      if (!had || FITS.indexOf(t.fit) < FITS.indexOf(had.fit)) best.set(key, { framework: t.framework, lo: t.lo, fit: t.fit })
    }
  }
  add(mission.standards)
  for (const step of mission.flow ?? []) {
    add(step.standards)
    for (const q of step.questions ?? []) add(q.standards)
  }
  return [...best.values()]
}
