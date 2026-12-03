// server/src/models/structured-question.model.ts
import mongoose, { Schema } from 'mongoose';
import { AssetSchema } from './asset.schema.js';

export const IB_COMMAND_TERMS = ['State', 'Define', 'List', 'Label', 'Draw', 'Write down', 'Measure', 'Calculate', 'Describe', 'Outline', 'Annotate', 'Distinguish', 'Estimate', 'Identify', 'Plot', 'Explain', 'Evaluate', 'Discuss', 'Suggest', 'Deduce', 'Determine', 'Show', 'Show that', 'Sketch', 'Predict', 'Justify', 'Compare', 'Compare and contrast', 'Derive'] as const;

const MarkschemePointSchema = new Schema({
  text: {
    type: String,
    required: true
  },
  point_type: {
    type: String,
    enum: ['Mandatory', 'Alternative (OWTTE)', 'Do Not Accept (DNA)'],
    required: true
  }
}, { _id: false });

export const StructuredQuestionSchema = new Schema({
  Question_Type: {
    type: String,
    default: 'Structured_Question',
    enum: ['Structured_Question'],
    required: true
  },
  Stem: {
    text: { type: String, required: true },
    assets: [AssetSchema]
  },
  Parts: [{
    part_label: { type: String, required: true },
    AO_level: { type: String, enum: ['AO1', 'AO2', 'AO3'], required: true },
    command_term: {
      type: String,
      enum: IB_COMMAND_TERMS,
      required: true
    },
    text: { type: String, required: true },
    assets: [AssetSchema],
    marks: { type: Number, required: true }
  }],
  Markscheme: [{
    part_label: { type: String, required: true },
    points: [MarkschemePointSchema]
  }],
  topicId: {
    type: Schema.Types.ObjectId,
    ref: 'Topic'
  }
}, { timestamps: true });

export const StructuredQuestion = mongoose.model('StructuredQuestion', StructuredQuestionSchema);
