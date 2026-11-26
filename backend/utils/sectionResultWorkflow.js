const transitions = {
  submitted_to_registrar: ['submitted_to_principal', 'returned_to_unit_leader'],
  submitted_to_principal: ['approved_by_principal'],
  approved_by_principal: ['published'],
  returned_to_unit_leader: ['submitted_to_registrar'],
}

export function canTransitionSectionResultStatus(from, to) {
  return transitions[from]?.includes(to) || false
}
