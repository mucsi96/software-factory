# Spec Delta

## REMOVED Requirements

### Requirement: Working directly on the default branch
**Reason**: The owner doesn't want to set a work branch. The factory always chooses `factory/<id>`, so there is no choice to confirm.
**Migration**: None. Existing projects that work on the default branch go on doing so, and starting them over stays refused. A new project works on `factory/<id>`, and its final pull request brings the result to the base branch.
