'use strict';

const cvTemplates = () => ([
  {
    "id": "original",
    "name": "Original CV structure",
    "rules": "One-page English CV. Name and contact header, keywords, professional summary, reverse-chronological experience, selected factual achievements, project links, education and technical skills. Use concise evidence-backed bullets; retain exact dates and scope. Original DOCX layout not yet attached."
  },
  {
    "id": "compact",
    "name": "Compact CV",
    "rules": "Use concise factual bullets. Prioritise relevant evidence. Do not invent achievements."
  },
  {
    "id": "detailed",
    "name": "Detailed CV",
    "rules": "Include relevant context and measurable results. Keep dates and scope accurate."
  }
]);

const LEGACY_MASTER_RULES = "Original one-page English CV: A4; Arial; 16 pt bold name, 10.5 pt body, 11.5 pt bold section headings with bottom rules; margins 0.99 cm top/bottom, 1.41 cm left/right. Header: name, contact, Keywords. Sections: Summary, Experience, Education & Skills. Reverse chronological employment; dates right aligned; concise bulleted evidence; project links where relevant. Keep facts and dates accurate. Target one page; review overflow.";

const MASTER_RULES = [
  "Follow the structure of the original CV template. Write a one-page English CV on A4.",
  "Start with the candidate’s name, a contact line with a Home Page link when available, and one Keywords line tailored to the role.",
  "Use these section headings in order: Summary, Experience, Education & Skills.",
  "Write a short, role-specific summary. List experience in reverse chronological order with the company, function and title on the left and dates aligned on the right. Include an accurate, concise career-break entry where relevant.",
  "Select evidence-backed bullets that show individual contributions and measurable outcomes. Keep dates, scope and metrics faithful to the source. Group relevant project reference links after the bullets for the corresponding role.",
  "In Education & Skills, list the degree and dates, then Tools with applicable certifications and Languages with proficiency levels.",
  "Use Arial, a 16 pt bold name, 10.5 pt body text, and 11.5 pt bold section headings with bottom rules. Margins are 0.99 cm top and bottom and 1.41 cm left and right. Review overflow and prioritise the most relevant evidence."
].join(" ");

const master = () => ({ id: 'original', name: 'Master CV — Original Word layout', rules: MASTER_RULES });

function refreshMasterTemplate(templates) {
  const original = templates.find(template => template.id === 'original');
  if (!original) {
    templates.unshift(master());
    return;
  }
  const placeholder = cvTemplates().find(template => template.id === 'original');
  if (original.rules === placeholder.rules || original.rules === LEGACY_MASTER_RULES) {
    original.rules = MASTER_RULES;
    if (original.name === placeholder.name) original.name = master().name;
  }
  const index = templates.indexOf(original);
  if (index > 0) templates.unshift(...templates.splice(index, 1));
}
