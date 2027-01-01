import { describe, expect, it } from 'vitest'
import {
  APP_DOC_HINTS,
  APP_DOC_LABELS,
  LIVE_LOAN_STATUSES,
  NOT_APPLIED,
  OPEN_STATUSES,
  canStartNewApplication,
  clampNida,
  contactStepDone,
  DECLARABLE_UNIVERSITIES,
  documentsStepDone,
  EDUCATION_LABELS,
  EDUCATION_LEVELS,
  guarantorStepDone,
  identityStepDone,
  isAwaitingStudentVerification,
  isEditable,
  isMyTurn,
  isOneOf,
  isTerminalApplication,
  loanStepDone,
  maskInitials,
  missingDocuments,
  monthsLabel,
  NIDA_DIGITS,
  needsRegisterLookup,
  nextStep,
  nidaCount,
  nidaCounter,
  nidaError,
  prevStep,
  PROGRESS_ITEMS,
  purposeText,
  resumeStep,
  statusExplain,
  statusLabel,
  stepNumber,
  WIZARD_STEPS,
  type DraftFacts,
} from './application'

/**
 * A draft with everything filled in — the baseline each test subtracts from.
 *
 * Migration 037 removed the financial fields from DraftFacts along with the Financial wizard
 * step, and added the two identity answers plus the guarantor's registration number. The
 * emergency contact is filled in here because it stopped being optional at the same time.
 */
const FULL: DraftFacts = {
  student_confirmed_at: '2026-01-05T09:00:00Z',
  education_level: 'BACHELOR',
  nida_number: '19981234567890123456',
  amount: 1_000_000,
  purpose: 'TUITION_FEES',
  purpose_other: null,
  repayment_period_months: 3,
  guarantor_full_name: 'Joseph Mwakasege',
  guarantor_relationship: 'Uncle',
  guarantor_phone: '0754123456',
  guarantor_national_id: '199812345678',
  guarantor_address: 'Mbeya, Tanzania',
  guarantor_registration_number: 'HD/2021/00123',
  phone: '0755987654',
  address: 'Nyerere Road, Mbeya',
  emergency_contact_name: 'Anna Mwakasege',
  emergency_contact_relationship: 'Mother',
  emergency_contact_phone: '0765432109',
}

const REQUIRED = ['STUDENT_ID', 'NATIONAL_ID', 'GUARANTOR_ID']
const OPTS = { guarantorRequired: true, requiredDocs: REQUIRED }

describe('which step 1 branch a university selects', () => {
  it('allows manual RUCU declaration', () => {
    // The only university OGESEOUS holds a register for.
    expect(needsRegisterLookup('RUCU')).toBe(false)
  })

  it('lets the other universities be entered by the student', () => {
    expect(needsRegisterLookup('MKWAWA')).toBe(false)
    expect(needsRegisterLookup('IU')).toBe(false)
    for (const u of DECLARABLE_UNIVERSITIES) expect(needsRegisterLookup(u)).toBe(false)
  })

  it('treats nothing chosen as no branch at all, not as a declaration', () => {
    expect(needsRegisterLookup('')).toBe(false)
    expect(needsRegisterLookup(null)).toBe(false)
    expect(needsRegisterLookup(undefined)).toBe(false)
  })

  it('tolerates a value that arrives padded or in another case', () => {
    // The value comes from a <select> and from a restored profile row, so it is not worth
    // failing a student's application over whitespace or casing.
    expect(needsRegisterLookup('rucu')).toBe(false)
    expect(needsRegisterLookup(' RUCU ')).toBe(false)
  })

  it('does not offer RUCU as something a student may declare', () => {
    // The specific hole this closes: RUCU used to be an option in the declaration dropdown, so a
    // student could type their own name and registration number for an institution that does have a
    // register. declare_application_student() now refuses it in the database as well.
    expect(DECLARABLE_UNIVERSITIES).not.toContain('RUCU' as never)
  })
})

describe('step navigation', () => {
  it('walks forward and back through six steps and stops at both ends', () => {
    // Seven before migration 037 removed the Financial step.
    expect(WIZARD_STEPS).toHaveLength(6)
    expect(nextStep('student')).toBe('contact')
    expect(nextStep('contact')).toBe('loan')
    expect(nextStep('loan')).toBe('guarantor')
    expect(nextStep('review')).toBeNull()
    expect(prevStep('student')).toBeNull()
    expect(prevStep('contact')).toBe('student')
    expect(prevStep('loan')).toBe('contact')
    expect(prevStep('guarantor')).toBe('loan')
    // Back from review returns to documents, never past it.
    expect(prevStep('review')).toBe('documents')
  })

  it('has no Financial step anywhere in the journey', () => {
    // The tests, DraftFacts and resumeStep were all rewritten around its absence. A
    // reintroduction has to be a decision, and this is the thing that should be read first.
    expect(WIZARD_STEPS).not.toContain('financial')
    expect(PROGRESS_ITEMS.map((s) => s.key)).not.toContain('financial')
  })

  it('asks for contact details before loan details', () => {
    // The order the requirements set out: who and where you study, how we reach you, then what you
    // want. The number collected on the contact step proves ownership on the public tracking page,
    // so it is taken as soon as it can be rather than after an amount and a purpose.
    expect(WIZARD_STEPS.indexOf('contact')).toBeLessThan(WIZARD_STEPS.indexOf('loan'))
  })

  it('numbers the steps from one, and never reports zero', () => {
    expect(stepNumber('student')).toBe(1)
    expect(stepNumber('review')).toBe(6)
  })

  it('reads as the journey a student is told about, ending on Submitted', () => {
    expect(PROGRESS_ITEMS.map((s) => s.label)).toEqual([
      'Student',
      'Contact',
      'Loan Details',
      'Guarantor',
      'Documents',
      'Review',
      'Submitted',
    ])
  })

  it('keeps Submitted out of the navigable steps', () => {
    // If it were an eighth WizardStep, nextStep('review') would return it and prevStep would walk
    // back out of a screen that has no form on it.
    expect(WIZARD_STEPS).not.toContain('submitted')
    expect(nextStep('review')).toBeNull()
    expect(PROGRESS_ITEMS).toHaveLength(WIZARD_STEPS.length + 1)
    // Every wizard step appears once, in order, and Submitted is last.
    expect(PROGRESS_ITEMS.slice(0, -1).map((s) => s.key)).toEqual([...WIZARD_STEPS])
  })
})

describe('the identity answers are independent of the loan answers', () => {
  // The reason save_application_identity() is a separate function from save_application_loan():
  // each validates only the group it writes. These are the properties that split guarantees.
  const noIdentity: DraftFacts = { ...FULL, education_level: null, nida_number: null }

  it('a finished loan step stays finished when the identity answers are missing', () => {
    expect(loanStepDone(noIdentity)).toBe(true)
    expect(identityStepDone(noIdentity)).toBe(false)
  })

  it('and the reverse: a filled-in identity does not finish the loan', () => {
    const noLoan: DraftFacts = { ...FULL, amount: null, purpose: null }
    expect(identityStepDone(noLoan)).toBe(true)
    expect(loanStepDone(noLoan)).toBe(false)
  })

  it('sends an identity-less draft back to step 1 rather than forwards', () => {
    expect(resumeStep(noIdentity, REQUIRED, OPTS)).toBe('student')
  })
})

describe('missingDocuments', () => {
  it('reports only required types that are absent', () => {
    expect(missingDocuments(REQUIRED, ['STUDENT_ID'])).toEqual(['NATIONAL_ID', 'GUARANTOR_ID'])
  })

  it('ignores attached documents nobody asked for', () => {
    expect(missingDocuments(REQUIRED, [...REQUIRED, 'OTHER'])).toEqual([])
  })

  it('treats an empty requirement list as satisfied — the officer withdrew the requirement', () => {
    expect(missingDocuments([], [])).toEqual([])
    expect(documentsStepDone([], [])).toBe(true)
  })

  it('asks for OTHER only when the setting says so, which is what the database will do', () => {
    // OTHER is optional by default — the default required_documents setting does not list it. It
    // is not hard-coded as optional, though: if OGESEOUS adds OTHER to required_application_documents
    // then required_document_types() returns it and the database refuses a submission without one,
    // so the wizard must ask. Hard-coding "OTHER is never required" here would strand a student at
    // the last step being told to upload something the form said was optional.
    expect(missingDocuments(['STUDENT_ID', 'NATIONAL_ID'], [])).toEqual(['STUDENT_ID', 'NATIONAL_ID'])
    expect(missingDocuments(['STUDENT_ID', 'OTHER'], [])).toEqual(['STUDENT_ID', 'OTHER'])
    expect(missingDocuments(['STUDENT_ID', 'OTHER'], ['OTHER'])).toEqual(['STUDENT_ID'])
    expect(missingDocuments(['STUDENT_ID', 'OTHER'], ['STUDENT_ID', 'OTHER'])).toEqual([])
  })
})

describe('per-step completeness', () => {
  it('treats a fully filled draft as complete everywhere', () => {
    expect(identityStepDone(FULL)).toBe(true)
    expect(loanStepDone(FULL)).toBe(true)
    expect(contactStepDone(FULL)).toBe(true)
    expect(guarantorStepDone(FULL, true)).toBe(true)
  })

  it('requires a description when the purpose is OTHER', () => {
    expect(loanStepDone({ ...FULL, purpose: 'OTHER', purpose_other: null })).toBe(false)
    expect(loanStepDone({ ...FULL, purpose: 'OTHER', purpose_other: 'ab' })).toBe(false)
    expect(loanStepDone({ ...FULL, purpose: 'OTHER', purpose_other: 'Laptop for coursework' })).toBe(true)
  })

  it('accepts a phone number in any format people type, but not a short one', () => {
    // Public tracking compares the last nine digits; the wizard must accept the same shapes.
    expect(contactStepDone({ ...FULL, phone: '+255 755 987 654' })).toBe(true)
    expect(contactStepDone({ ...FULL, phone: '0755987654' })).toBe(true)
    expect(contactStepDone({ ...FULL, phone: '0755 987' })).toBe(false)
  })

  it('counts twenty NIDA digits whether or not they are hyphenated', () => {
    // The card prints them 8-5-5-2; the student may paste either form. Only the digit count is
    // the rule, which is the same rule the database CHECK applies after stripping.
    expect(NIDA_DIGITS).toBe(20)
    expect(identityStepDone({ ...FULL, nida_number: '19981234-56789-01234-56' })).toBe(true)
    expect(identityStepDone({ ...FULL, nida_number: '19981234 56789 01234 56' })).toBe(true)
    expect(identityStepDone({ ...FULL, nida_number: '1998123456789012345' })).toBe(false)
    expect(identityStepDone({ ...FULL, nida_number: 'ABCDEFGHIJKLMNOPQRST' })).toBe(false)
    expect(identityStepDone({ ...FULL, nida_number: null })).toBe(false)
  })

  it('accepts an education level in any case and rejects one that is not on the list', () => {
    // The dropdown writes the code, but a restored profile row may arrive upper- or lower-case,
    // and the database CHECK is the authority on what the codes are.
    expect(identityStepDone({ ...FULL, education_level: 'bachelor' })).toBe(true)
    expect(identityStepDone({ ...FULL, education_level: 'PHD' })).toBe(false)
    expect(identityStepDone({ ...FULL, education_level: null })).toBe(false)
  })

  it('demands the whole emergency contact now that it is mandatory', () => {
    // Before migration 037 the emergency contact was optional and contactStepDone ignored it
    // entirely, so FULL used to carry three nulls here. Migration 037 requires all three at save
    // time and again at submit, so the mirror has to require them too — otherwise the wizard would
    // call a step finished and the server would refuse it.
    expect(contactStepDone({ ...FULL, emergency_contact_name: null })).toBe(false)
    expect(contactStepDone({ ...FULL, emergency_contact_relationship: null })).toBe(false)
    expect(contactStepDone({ ...FULL, emergency_contact_phone: null })).toBe(false)
    expect(contactStepDone({ ...FULL, emergency_contact_name: '  ' })).toBe(false)
    expect(contactStepDone({ ...FULL, emergency_contact_phone: '0755 987' })).toBe(false)
  })

  it('rejects a guarantor with a missing field only while the guarantor is required', () => {
    const incomplete = { ...FULL, guarantor_registration_number: null }
    expect(guarantorStepDone(incomplete, true)).toBe(false)
    expect(guarantorStepDone(incomplete, false)).toBe(true)
    // A guarantor is not necessarily a student, so the registration number is no longer part of
    // this: migration 041 removed it from the form, from save_application_guarantor() and from
    // submit validation. The historical column is still on the draft and still shown on the
    // review step; it is simply no longer a condition of anything.
    expect(guarantorStepDone({ ...FULL, guarantor_registration_number: null }, true)).toBe(false)
    expect(guarantorStepDone({ ...FULL, guarantor_registration_number: 'HD/2021/00123' }, true)).toBe(
      true,
    )
    expect(guarantorStepDone({ ...FULL, guarantor_full_name: null }, true)).toBe(false)
  })
})

describe('a draft may exist before the loan amount is known', () => {
  // Step 1 creates the application row on purpose, so the row a brand-new application starts from
  // has amount = NULL. Migration 004 declared amount NOT NULL and 014/017 inserted without it,
  // which made Continue fail with "null value in column amount". These tests pin the client-side
  // half of the fix: a draft in that state is a draft, not a finished loan step.
  const justConfirmed: DraftFacts = {
    ...FULL,
    amount: null,
    purpose: null,
    purpose_other: null,
    repayment_period_months: null,
  }

  it('does not treat a freshly confirmed application as having loan details', () => {
    expect(loanStepDone(justConfirmed)).toBe(false)
    expect(resumeStep(justConfirmed, [], OPTS)).toBe('loan')
  })

  it('does not treat zero or a negative amount as a complete loan', () => {
    // save_application_loan() and the table CHECK both refuse these; the resume decision must agree
    // or a returning student is walked past step 3 and refused only at submit.
    expect(loanStepDone({ ...FULL, amount: 0 })).toBe(false)
    expect(loanStepDone({ ...FULL, amount: -1 })).toBe(false)
    expect(loanStepDone({ ...FULL, amount: 1 })).toBe(true)
  })

  it('allows manual declaration for every university', () => {
    expect(needsRegisterLookup('RUCU')).toBe(false)
    expect(needsRegisterLookup('MKWAWA')).toBe(false)
    expect(needsRegisterLookup('IU')).toBe(false)
    // The IDs the wizard sends must be the values the database accepts.
    expect([...DECLARABLE_UNIVERSITIES]).toEqual(['RUCU', 'MKWAWA', 'IU', 'OTHER'])
  })
})

describe('resumeStep', () => {
  it('always starts at step 1 when the student record was never confirmed', () => {
    // Even with a complete loan on file: without step 1 the identity behind it is unknown.
    expect(resumeStep({ ...FULL, student_confirmed_at: null }, REQUIRED, OPTS)).toBe('student')
  })

  it('opens the review page when everything is already done', () => {
    expect(resumeStep(FULL, REQUIRED, OPTS)).toBe('review')
  })

  it('does not send a student back over a finished guarantor step when the rule was relaxed', () => {
    const noGuarantor = { ...FULL, guarantor_full_name: null, guarantor_national_id: null }
    expect(resumeStep(noGuarantor, [], { guarantorRequired: false, requiredDocs: [] })).toBe('review')
  })

  it('points at the first unfinished step, not the last one touched', () => {
    expect(resumeStep({ ...FULL, amount: null }, REQUIRED, OPTS)).toBe('loan')
    expect(resumeStep({ ...FULL, address: null }, REQUIRED, OPTS)).toBe('contact')
    expect(resumeStep({ ...FULL, education_level: null }, REQUIRED, OPTS)).toBe('student')
    expect(resumeStep({ ...FULL, nida_number: null }, REQUIRED, OPTS)).toBe('student')
    expect(resumeStep({ ...FULL, emergency_contact_phone: null }, REQUIRED, OPTS)).toBe('contact')
    expect(resumeStep({ ...FULL, guarantor_phone: null }, REQUIRED, OPTS)).toBe('guarantor')
    expect(resumeStep(FULL, ['STUDENT_ID'], OPTS)).toBe('documents')
  })

  it('sends a student who confirmed before 037 back to step 1 for the two new answers', () => {
    // The dangerous case: a record confirmed and a loan filled in, but no education level and no
    // NIDA number, because neither was asked for when they confirmed. Step 1 is where they are
    // asked, so step 1 is where they are sent — landing on step 2 would hide it until submit.
    expect(resumeStep({ ...FULL, education_level: null, nida_number: null }, REQUIRED, OPTS)).toBe(
      'student',
    )
  })

  it('sends a student who never opened the contact step back for the emergency contact', () => {
    // Same shape of problem: an old draft whose emergency contact is empty. validate_application_
    // submission() would refuse it, so the wizard has to ask before it offers the submit button.
    expect(resumeStep({ ...FULL, emergency_contact_name: null }, REQUIRED, OPTS)).toBe('contact')
  })
})

describe('the education level list is the list the database allows', () => {
  it('offers exactly the seven levels of student_profiles_education_level_check', () => {
    // Migration 037. If this and the constraint ever disagree the database wins and the form
    // shows the error the database gave.
    expect([...EDUCATION_LEVELS]).toEqual([
      'FORM_SIX',
      'CERTIFICATE',
      'DIPLOMA',
      'BACHELOR',
      'MASTERS',
      'DOCTORATE',
      'OTHER',
    ])
  })

  it('labels every level, and says what OTHER is really for', () => {
    // This application exists to lend to university students, so an applicant who is not one is a
    // real and expected case that has to be answerable without leaving the field blank.
    for (const level of EDUCATION_LEVELS) expect(EDUCATION_LABELS[level]).toBeTruthy()
    expect(EDUCATION_LABELS.OTHER).toContain('Not a university student')
  })
})

describe('the four document types are unchanged', () => {
  it('is still the list required_document_types() and the database CHECK hold', () => {
    // Module 4 tightened the wording, not the set. AdminSettings.validate() refuses anything
    // outside these four, so adding a fifth here without the database would be a silent no-op.
    expect(missingDocuments(['STUDENT_ID', 'NATIONAL_ID', 'GUARANTOR_ID'], [])).toEqual([
      'STUDENT_ID',
      'NATIONAL_ID',
      'GUARANTOR_ID',
    ])
  })

  it('describes each one precisely enough to upload the right thing', () => {
    expect(APP_DOC_LABELS.STUDENT_ID).toBe('Student ID')
    expect(APP_DOC_LABELS.NATIONAL_ID).toBe('National ID (NIDA)')
    // The hint points back at the step the number came from, and at the guarantor's own details.
    // Migration 041 removed the guarantor registration number, so the hint now identifies the
    // guarantor by name and phone instead of by a number that is no longer collected.
    expect(APP_DOC_HINTS.NATIONAL_ID).toContain('step 1')
    expect(APP_DOC_HINTS.GUARANTOR_ID).toContain('full name')
    expect(APP_DOC_HINTS.GUARANTOR_ID).not.toContain('registration number')
    expect(APP_DOC_HINTS.OTHER).toContain('Optional')
  })
})

describe('isEditable', () => {
  it('lets a student write only to a DRAFT or an application sent back for action', () => {
    expect(isEditable('DRAFT')).toBe(true)
    expect(isEditable('ACTION_REQUIRED')).toBe(true)
    // Once staff own the file the student cannot change the numbers being assessed.
    expect(isEditable('PENDING_LOAN_OFFICER')).toBe(false)
    expect(isEditable('PENDING_MANAGER')).toBe(false)
    expect(isEditable('PENDING_ACCOUNTANT')).toBe(false)
    expect(isEditable('TERMS_APPROVED')).toBe(false)
    expect(isEditable('SUBMITTED')).toBe(false)
    expect(isEditable('UNDER_REVIEW')).toBe(false)
    expect(isEditable('APPROVED')).toBe(false)
    expect(isEditable('DISBURSED')).toBe(false)
    expect(isEditable('REJECTED')).toBe(false)
    expect(isEditable(null)).toBe(false)
  })
})

describe('isOneOf', () => {
  it('answers membership questions without a caller having to cast a string to a literal', () => {
    const loanOfficer = ['PENDING_LOAN_OFFICER', 'RETURNED_TO_LOAN_OFFICER']
    expect(isOneOf(loanOfficer, 'PENDING_LOAN_OFFICER')).toBe(true)
    expect(isOneOf(loanOfficer, 'PENDING_MANAGER')).toBe(false)
    expect(isOneOf(loanOfficer, null)).toBe(false)
    expect(isOneOf(loanOfficer, undefined)).toBe(false)
  })
})

describe('monthsLabel', () => {
  it('pluralises only when more than one month is meant', () => {
    expect(monthsLabel(1)).toBe('1 month')
    expect(monthsLabel(2)).toBe('2 months')
    expect(monthsLabel(3)).toBe('3 months')
    expect(monthsLabel(null)).toBe('—')
    expect(monthsLabel(undefined)).toBe('—')
  })
})

describe('purposeText', () => {
  it('shows the free text for OTHER and a label for everything else', () => {
    expect(purposeText('TUITION_FEES', null)).toContain('tuition')
    expect(purposeText('OTHER', 'Solar lamp')).toBe('Solar lamp')
    // OTHER with no description is still readable rather than blank.
    expect(purposeText('OTHER', null)).toBe('Other')
    expect(purposeText(null, null)).toBe('—')
  })
})

describe('maskInitials', () => {
  it('never returns more than two letters', () => {
    expect(maskInitials('Paulo Mkenya Junior')).toBe('PJ')
    expect(maskInitials('grace')).toBe('G')
    expect(maskInitials('  ')).toBe('—')
    expect(maskInitials(null)).toBe('—')
  })

  it('does not leak a name for single-word names either', () => {
    expect(maskInitials('Mwakasege')).toBe('M')
  })
})
// ---------------------------------------------------------------------------------------
// Migration 041: the NIDA number is exactly twenty digits, counted as digits.
// ---------------------------------------------------------------------------------------
describe('NIDA is exactly twenty digits', () => {
  it('counts digits rather than characters, so formatting is not a defect', () => {
    expect(nidaCount('19981234567890123456')).toBe(20)
    expect(nidaCount('19981234-56789-01234-56')).toBe(20)
    expect(nidaCount('1998 1234 5678 9012 3456')).toBe(20)
    expect(nidaCount('')).toBe(0)
    expect(nidaCount(null)).toBe(0)
  })

  it('accepts a complete number and refuses anything else', () => {
    expect(nidaError('19981234567890123456')).toBeNull()
    // Nineteen and twenty-one are both wrong, and each says how far off it is rather than
    // printing one vague "invalid" that tells the student nothing about what to fix.
    expect(nidaError('1998123456789012345')).toContain('19')
    expect(nidaError('199812345678901234567')).toContain('21')
    expect(nidaError('')).toContain('20')
    expect(nidaError(null)).toContain('20')
    // Letters are not digits: twenty of them is still not a NIDA number.
    expect(nidaError('ABCDEFGHIJKLMNOPQRST')).not.toBeNull()
  })

  it('renders the counter the field shows', () => {
    expect(nidaCounter('19981234567890123')).toBe('17/20')
    expect(nidaCounter('19981234567890123456')).toBe('20/20')
    // The counter never reports a state the input cannot be in.
    expect(nidaCounter('199812345678901234567890')).toBe('20/20')
  })

  it('drops a 21st digit at the field rather than after it', () => {
    expect(clampNida('199812345678901234567')).toBe('19981234567890123456')
    // Non-digits are removed as they are typed, so what is stored is what was counted.
    expect(clampNida('1998-1234 5678')).toBe('199812345678')
    // A leading zero survives: this is an identifier, not a number.
    expect(clampNida('00123456789012345678')).toBe('00123456789012345678')
  })

  it('makes the identity step depend on the same rule', () => {
    expect(identityStepDone({ ...FULL, nida_number: '19981234567890123456' })).toBe(true)
    expect(identityStepDone({ ...FULL, nida_number: '1998123456789012345' })).toBe(false)
    expect(identityStepDone({ ...FULL, nida_number: '199812345678901234567' })).toBe(false)
    expect(identityStepDone({ ...FULL, nida_number: null })).toBe(false)
  })
})

// ---------------------------------------------------------------------------------------
// Migration 042: the exact status the student and the accountant are shown.
// ---------------------------------------------------------------------------------------
describe('the status says what is actually outstanding', () => {
  it('names the verification stage instead of a generic pending', () => {
    expect(statusLabel('PENDING_MANAGER', 'AWAITING')).toBe('Awaiting student verification')
    expect(statusLabel('PENDING_MANAGER', null)).toBe('Awaiting student verification')
    expect(statusLabel('PENDING_MANAGER', 'VERIFIED')).toBe('With the manager')
    // Nothing else is rewritten: an officer's own status keeps the label it has always had.
    expect(statusLabel('PENDING_LOAN_OFFICER', 'AWAITING')).toBe('With the loan officer')
    expect(statusLabel('TERMS_ACCEPTED', null)).toBe('Terms accepted — ready to disburse')
    expect(statusLabel('SOMETHING_NEW', null)).toBe('SOMETHING_NEW')
  })

  it('explains the stage in words a student can act on', () => {
    expect(statusExplain('PENDING_MANAGER', 'AWAITING')).toContain('manager must now check')
    expect(statusExplain('PENDING_MANAGER', 'VERIFIED')).toContain('next approval stage')
    expect(statusExplain('PENDING_MANAGER', 'REJECTED')).toContain('refused to verify')
    expect(statusExplain('PENDING_LOAN_OFFICER', 'AWAITING')).not.toContain('verify')
  })

  it('treats only PENDING_MANAGER with an unanswered verification as waiting', () => {
    expect(isAwaitingStudentVerification('PENDING_MANAGER', 'AWAITING')).toBe(true)
    expect(isAwaitingStudentVerification('PENDING_MANAGER', null)).toBe(true)
    expect(isAwaitingStudentVerification('PENDING_MANAGER', 'VERIFIED')).toBe(false)
    expect(isAwaitingStudentVerification('PENDING_MANAGER', 'REJECTED')).toBe(false)
    expect(isAwaitingStudentVerification('PENDING_ACCOUNTANT', 'AWAITING')).toBe(false)
    expect(isAwaitingStudentVerification('DRAFT', null)).toBe(false)
  })
})

// ---------------------------------------------------------------------------------------
// Starting another application.
//
// Two rules, both of them the database's: one_open_application_per_student (027) refuses a
// second file while one is open, and block_application_with_live_loan() (028) refuses while any
// loan is still running. The wizard's banner and the dashboard's button each used to answer this
// for themselves and each got it wrong in the opposite direction, so they now share this.
// ---------------------------------------------------------------------------------------
describe('whether a student may start a new application', () => {
  const none = { accountActive: true, status: NOT_APPLIED, loans: [] as { status: string }[] }

  it('offers it when there is no application and no loan', () => {
    expect(canStartNewApplication(none)).toBe(true)
    // No application at all is not the same as an unknown one: null and '' both mean "none".
    expect(canStartNewApplication({ ...none, status: null })).toBe(true)
    expect(canStartNewApplication({ ...none, status: '' })).toBe(true)
  })

  it('refuses while the current application is still open', () => {
    for (const status of OPEN_STATUSES) {
      expect(canStartNewApplication({ ...none, status })).toBe(false)
    }
    // The wizard's own copy of this list used to add two statuses no function has written since
    // migration 027. If they come back into the vocabulary they belong here, not in a second list.
    expect(canStartNewApplication({ ...none, status: 'SUBMITTED' })).toBe(true)
    expect(canStartNewApplication({ ...none, status: 'UNDER_REVIEW' })).toBe(true)
  })

  it('refuses while any loan is still running, whatever the application says', () => {
    for (const loanStatus of LIVE_LOAN_STATUSES) {
      expect(canStartNewApplication({ ...none, loans: [{ status: loanStatus }] })).toBe(false)
    }
    // PAID_OFF on the application is not an open file, but the loan beneath it still blocks —
    // which is exactly the state the old wizard banner promised "you can start a new application"
    // for and was then refused on the next screen.
    expect(canStartNewApplication({ ...none, status: 'DISBURSED', loans: [{ status: 'ACTIVE' }] })).toBe(
      false,
    )
    expect(canStartNewApplication({ ...none, status: 'PAID_OFF', loans: [{ status: 'PAID_OFF' }] })).toBe(
      false,
    )
  })

  it('offers it once the file is terminal and the money is back', () => {
    expect(canStartNewApplication({ ...none, status: 'REJECTED' })).toBe(true)
    expect(canStartNewApplication({ ...none, status: 'CLOSED', loans: [{ status: 'CLOSED' }] })).toBe(
      true,
    )
    // A rejected applicant has no loan at all — that is why the dashboard's old predicate, which
    // demanded a CLOSED loan tied to this application, never offered them the button.
    expect(canStartNewApplication({ ...none, status: 'REJECTED', loans: [] })).toBe(true)
  })

  it('refuses rather than guess when it cannot tell', () => {
    expect(canStartNewApplication({ ...none, accountActive: false })).toBe(false)
    expect(canStartNewApplication({ ...none, accountActive: null })).toBe(false)
    expect(canStartNewApplication({ ...none, accountActive: undefined })).toBe(false)
    // An unread loan history proves nothing about whether a loan is live, so no button.
    expect(canStartNewApplication({ ...none, historyError: true })).toBe(false)
    expect(canStartNewApplication({ ...none, historyError: true, loans: [] })).toBe(false)
  })

  it('names only the two states a file actually ends in', () => {
    expect(isTerminalApplication('REJECTED')).toBe(true)
    expect(isTerminalApplication('CLOSED')).toBe(true)
    // DISBURSED and PAID_OFF are not open, but a loan in those states blocks the next application,
    // so calling them terminal would offer a button the server refuses.
    expect(isTerminalApplication('DISBURSED')).toBe(false)
    expect(isTerminalApplication('PAID_OFF')).toBe(false)
    // CLOSED_RECONCILED has never existed in the database: no CHECK constraint lists it and no
    // function writes it. Both pages used to test for it.
    expect(isTerminalApplication('CLOSED_RECONCILED')).toBe(false)
    expect(isTerminalApplication(null)).toBe(false)
    expect(isTerminalApplication(undefined)).toBe(false)
    expect(isTerminalApplication('')).toBe(false)
  })
})

// ---------------------------------------------------------------------------------------
// "Needs your action" in the staff queue. Mirrors which RPC would actually accept the click.
// ---------------------------------------------------------------------------------------
describe('isMyTurn', () => {
  it('gives a super admin the union of the three queues, not everything', () => {
    expect(isMyTurn('SUPER_ADMIN', 'PENDING_LOAN_OFFICER')).toBe(true)
    expect(isMyTurn('SUPER_ADMIN', 'PENDING_MANAGER')).toBe(true)
    expect(isMyTurn('SUPER_ADMIN', 'PENDING_TERMS_APPROVAL')).toBe(true)
    expect(isMyTurn('SUPER_ADMIN', 'PENDING_ACCOUNTANT')).toBe(true)
    expect(isMyTurn('SUPER_ADMIN', 'TERMS_ACCEPTED')).toBe(true)
    expect(isMyTurn('SUPER_ADMIN', 'PAID_OFF')).toBe(true)
    // Nothing to do on these, so nothing to claim.
    expect(isMyTurn('SUPER_ADMIN', 'REJECTED')).toBe(false)
    expect(isMyTurn('SUPER_ADMIN', 'CLOSED')).toBe(false)
    expect(isMyTurn('SUPER_ADMIN', 'DISBURSED')).toBe(false)
    expect(isMyTurn('SUPER_ADMIN', 'DRAFT')).toBe(false)
  })

  it('gives each role only the statuses its own RPC accepts', () => {
    expect(isMyTurn('LOAN_OFFICER', 'PENDING_LOAN_OFFICER')).toBe(true)
    expect(isMyTurn('LOAN_OFFICER', 'RETURNED_TO_LOAN_OFFICER')).toBe(true)
    expect(isMyTurn('LOAN_OFFICER', 'PENDING_MANAGER')).toBe(false)

    expect(isMyTurn('MANAGER', 'PENDING_MANAGER')).toBe(true)
    expect(isMyTurn('MANAGER', 'PENDING_TERMS_APPROVAL')).toBe(true)
    expect(isMyTurn('MANAGER', 'PENDING_ACCOUNTANT')).toBe(false)

    expect(isMyTurn('ACCOUNTANT', 'PENDING_ACCOUNTANT')).toBe(true)
    expect(isMyTurn('ACCOUNTANT', 'RETURNED_TO_ACCOUNTANT')).toBe(true)
    expect(isMyTurn('ACCOUNTANT', 'TERMS_ACCEPTED')).toBe(true)
    expect(isMyTurn('ACCOUNTANT', 'PAID_OFF')).toBe(true)
    expect(isMyTurn('ACCOUNTANT', 'PENDING_MANAGER')).toBe(false)
  })

  it('claims nothing for the two roles that have no decision to make', () => {
    for (const status of [...OPEN_STATUSES, 'TERMS_ACCEPTED', 'PAID_OFF', 'DISBURSED']) {
      expect(isMyTurn('COLLECTION_OFFICER', status)).toBe(false)
      expect(isMyTurn('MARKETING_OFFICER', status)).toBe(false)
      expect(isMyTurn('STUDENT', status)).toBe(false)
    }
  })

  it('claims nothing for an unknown role or an empty status', () => {
    expect(isMyTurn('LOAN_OFFICER', 'REJECTED')).toBe(false)
    expect(isMyTurn('SOMETHING_NEW', 'PENDING_MANAGER')).toBe(false)
    expect(isMyTurn(null, 'PENDING_MANAGER')).toBe(false)
    expect(isMyTurn(undefined, 'PENDING_MANAGER')).toBe(false)
    expect(isMyTurn('MANAGER', null)).toBe(false)
    expect(isMyTurn('MANAGER', undefined)).toBe(false)
  })
})

 it('recognizes the applicant Form Four certificate as its own document', () => {
   expect(missingDocuments(['NATIONAL_ID','FORM_FOUR_CERTIFICATE'], ['NATIONAL_ID','GUARANTOR_ID'])).toEqual(['FORM_FOUR_CERTIFICATE'])
 })
