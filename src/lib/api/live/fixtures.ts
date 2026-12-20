/** A real record from GET /trainings/catalog (20 Dec 2026), trimmed of timestamps we ignore. */
export const sampleTraining = {
  "id": "3ce33c1c-ddc8-4a69-b81e-b0efd26b4b12",
  "title": "ACCA Financial Reporting",
  "description": "You will learn the basics of financial mamangement",
  "modalityId": "ec2abc0c-9ec8-4af8-bf35-225144d5e1d6",
  "categoryId": "584c1533-3d3b-40be-8f59-739f8b7c8aec",
  "duration": 1,
  "level": "BEGINNER",
  "language": "en",
  "thumbnailUrl": null,
  "status": "PUBLISHED",
  "metadata": {},
  "instructors": [
    {
      "id": "26c89d9b-ab37-4f9b-851a-e719e7aee8d6",
      "trainingId": "3ce33c1c-ddc8-4a69-b81e-b0efd26b4b12",
      "instructorId": "69ce0fe6-955d-417d-8667-ce483f55db9e",
      "customRate": 5000,
      "instructor": {
        "id": "69ce0fe6-955d-417d-8667-ce483f55db9e",
        "name": "Sola Taiwo",
        "email": "ws4dev+1@gmail.com"
      },
      "createdAt": "2026-11-26T15:27:48.702Z",
      "updatedAt": "2026-11-26T15:27:48.702Z",
      "deletedAt": null
    }
  ],
  "modality": {
    "id": "ec2abc0c-9ec8-4af8-bf35-225144d5e1d6",
    "code": "COHORT",
    "name": "Cohort-Based Training",
    "description": "Group learning delivered over a fixed schedule",
    "active": true,
    "createdAt": "2026-11-26T08:34:40.744Z",
    "updatedAt": "2026-11-26T08:34:40.744Z",
    "deletedAt": null
  },
  "category": {
    "id": "584c1533-3d3b-40be-8f59-739f8b7c8aec",
    "name": "Professional Exam",
    "description": "Certifications and professional examination prep (e.g. ACCA, CPA, CFA)",
    "active": true,
    "metadataConfig": {
      "examBody": "ICAN",
      "examCode": "ICA122"
    },
    "createdAt": "2026-11-26T08:34:40.744Z",
    "updatedAt": "2026-11-26T13:43:35.635Z",
    "deletedAt": null
  },
  "pricing": {
    "trainingId": "3ce33c1c-ddc8-4a69-b81e-b0efd26b4b12",
    "instructorId": "69ce0fe6-955d-417d-8667-ce483f55db9e",
    "basePrice": 5000,
    "finalPrice": 5000,
    "currency": "USD",
    "unit": "PER_SEAT",
    "source": "INSTRUCTOR_RATE",
    "ruleId": null,
    "isFree": false,
    "effectiveDate": "2026-12-20T11:20:42.887Z"
  },
  "createdAt": "2026-11-26T13:44:55.038Z",
  "updatedAt": "2026-11-26T15:27:48.702Z",
  "deletedAt": null
} as const;
