'use strict';

function cloneData(v) {
  return JSON.parse(JSON.stringify(v));
}

function seed() {
  return {
    bundleVersion: '',
    profile: Object.fromEntries('name location email phone homepage contactOther contact school faculty degree educationStart educationEnd educationOther education summary extendedSummary skills certifications languages targetDirections crossIndustryNarrative careerBoundaries'.split(' ').map(key => [key, ''])),
    experience: [],
    projects: [],
    philosophy: [],
    translations: {},
    templates: cvTemplates(),
    jobs: [],
    active: null
  };
}

function philosophyDefaults() {
  return [];
}

function splitContact(p) {
  const raw = String(p.contact || '');
  const parts = raw.split(/\s*\|\s*|\r?\n/).map(x => x.trim()).filter(Boolean);
  const detected = { location: '', email: '', phone: '', homepage: '', contactOther: '' };
  for (const part of parts) {
    if (/^https?:\/\//i.test(part) && !detected.homepage) detected.homepage = part;
    else if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(part) && !detected.email) detected.email = part;
    else if (/^\+?[\d\s().-]{7,}$/.test(part) && !detected.phone) detected.phone = part;
    else if (!detected.location && !/^(home page|homepage|个人主页)$/i.test(part) && !part.includes('@') && !/^https?:/i.test(part)) detected.location = part;
    else if (!/^(home page|homepage|个人主页)$/i.test(part)) detected.contactOther = [detected.contactOther, part].filter(Boolean).join(' | ');
  }
  for (const k of Object.keys(detected)) if (p[k] === undefined) p[k] = detected[k];
  p.contact = contactLine(p);
  return p;
}

function contactLine(p) {
  return [p.location, p.email, p.phone, p.homepage, p.contactOther]
    .map(x => String(x || '').trim())
    .filter(Boolean)
    .join(' | ');
}

function educationLine(p) {
  return [p.school, p.faculty, p.degree, [p.educationStart, p.educationEnd].filter(Boolean).join(' – '), p.educationOther]
    .map(x => String(x || '').trim())
    .filter(Boolean)
    .join(' | ');
}

function splitEducation(p) {
  if (p.school !== undefined) {
    p.education = educationLine(p);
    return p;
  }
  const raw = String(p.education || '');
  let parts = raw.split(/\s*\|\s*/).map(x => x.trim()).filter(Boolean);
  const dates = raw.match(/(\d{4}(?:[.-]\d{1,2})?)\s*[–—-]\s*(\d{4}(?:[.-]\d{1,2})?|Present)/i);
  if (dates) parts = parts.map(x => x.replace(dates[0], '').trim()).filter(Boolean);
  p.school = parts.length > 1 ? parts.shift() : '';
  p.faculty = parts.length > 1 ? parts.shift() : '';
  p.degree = parts.shift() || '';
  p.educationStart = dates?.[1] || '';
  p.educationEnd = dates?.[2] || '';
  p.educationOther = parts.join(' | ');
  p.education = educationLine(p);
  return p;
}

function links(d) {
  splitContact(d.profile);
  splitEducation(d.profile);
  d.profile.targetDirections ??= '';
  d.profile.crossIndustryNarrative ??= '';
  d.profile.careerBoundaries ??= '';
  d.translations ??= {};
  for (const e of d.experience) {
    if (!Array.isArray(e.projectIds)) {
      e.projectIds = d.projects
        .filter(p => p.company && e.company && e.company.toLowerCase().includes(p.company.toLowerCase()))
        .map(p => p.id);
    }
    if (e.department === undefined) {
      const oldRole = e.role || '';
      const parts = oldRole.split(' | ');
      e.department = parts.length > 1 ? parts.shift() : '';
      e.role = parts.join(' | ');
      const old = d.translations[e.id]?.role;
      if (old && old.en === oldRole) {
        const zs = old.zh.split(' | ');
        if (zs.length > 1) {
          d.translations[e.id].department = { en: e.department, zh: zs.shift() };
          d.translations[e.id].role = { en: e.role, zh: zs.join(' | ') };
        } else {
          d.translations[e.id].role = { en: e.role, zh: old.zh };
        }
      }
    }
  }
  return d;
}

function migrate(d) {
  if (!Array.isArray(d.philosophy)) {
    d.philosophy = philosophyDefaults();
    d.projects = d.projects.filter(p => p.id !== 'method');
  }
  d.profile.certifications ??= '';
  d.profile.languages ??= '';
  return d;
}

function applyCareerBundle(d, bundle) {
  const b = cloneData(bundle);
  // Preserve private local-only contact fields if the user entered them in the browser
  const localPrivate = {
    email: d.profile?.email || '',
    phone: d.profile?.phone || '',
    contactOther: d.profile?.contactOther || '',
    educationOther: d.profile?.educationOther || ''
  };
  d.profile = {
    ...b.profile,
    email: b.profile.email || localPrivate.email,
    phone: b.profile.phone || localPrivate.phone,
    contactOther: b.profile.contactOther || localPrivate.contactOther,
    educationOther: b.profile.educationOther || localPrivate.educationOther
  };
  d.profile.contact = contactLine(d.profile);
  d.profile.education = educationLine(d.profile);
  d.experience = b.experience;
  d.projects = b.projects;
  d.philosophy = b.philosophy;
  d.translations = { ...(d.translations || {}), ...(b.translations || {}) };
  d.bundleVersion = b.version;
  return links(d);
}

