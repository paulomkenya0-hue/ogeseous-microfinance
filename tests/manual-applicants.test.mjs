// Native Node smoke checks. No live database, no SMS credentials, no network traffic.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { needsRegisterLookup, missingDocuments, guarantorStepDone, APP_DOC_LABELS } from '../src/lib/application.ts'
import { site } from '../src/config/site.ts'
test('all applicant universities are self-declared',()=>{
  for(const u of ['RUCU','MKWAWA','IU','OTHER',null]) assert.equal(needsRegisterLookup(u),false)
})
test('Form Four certificate cannot be substituted with historical guarantor ID',()=>{
  assert.deepEqual(missingDocuments(['NATIONAL_ID','FORM_FOUR_CERTIFICATE'],['NATIONAL_ID','GUARANTOR_ID']),['FORM_FOUR_CERTIFICATE'])
  assert.equal(APP_DOC_LABELS.FORM_FOUR_CERTIFICATE,'Applicant Form Four certificate')
})
test('guarantor registration replaces NIDA for required guarantors',()=>{
  const g={guarantor_full_name:'Test Applicant',guarantor_relationship:'Friend',guarantor_phone:'0620000000',guarantor_address:'Iringa',guarantor_registration_number:'REG/1234',guarantor_national_id:null}
  assert.equal(guarantorStepDone(g,true),true)
  assert.equal(guarantorStepDone({...g,guarantor_registration_number:null},true),false)
  assert.equal(guarantorStepDone({},false),true)
})
test('brand and contact fallback',()=>{
  assert.equal(site.contact.phone,'0622833881')
  assert.equal(site.contact.email,'ogesaanthony664@gmail.com')
  assert.equal(site.contact.hours,'24/7')
  assert.equal(site.logoUrl,'/logo.webp')
})
