// server/src/routes/generate.routes.ts
import { Router, type Request, type Response } from 'express';
import { AzureOpenAI } from 'openai';
import { requireAuth } from '../middleware/auth.middleware.js';

import { mcqResponseFormat } from '../utils/openai/mcq.schema.js';
import { structuredQuestionResponseFormat } from '../utils/openai/structured-question.schema.js';
import { testBlueprintResponseFormat } from '../utils/openai/test-blueprint.schema.js';
import { BASE_CONTEXT, getMCQPrompt, getStructuredPrompt, getVisualAssetPrompt } from '../utils/openai/prompts.js';
import { QuestionService } from '../services/question.service.js';

import { MCQ } from '../models/mcq.model.js';
import { StructuredQuestion } from '../models/structured-question.model.js';

import cloudinary from '../utils/cloudinary/cloudinary.js';

const router = Router();

// Initialize the Azure OpenAI client
const azureClient = new AzureOpenAI({
  apiKey: process.env.AZURE_OPENAI_API_KEY,
  endpoint: process.env.AZURE_OPENAI_ENDPOINT,
  apiVersion: process.env.AZURE_OPENAI_API_VERSION,
});

router.post('/blueprint', requireAuth, async (req: Request, res: Response): Promise<void> => {
  try {
    const { topics, totalMarks, mcqAllocation, sfrAllocation, dbqAllocation } = req.body;

    if (!topics || !totalMarks) {
      res.status(400).json({ message: 'Missing required blueprint parameters' });
      return;
    }

    if (mcqAllocation + sfrAllocation + dbqAllocation !== totalMarks) {
        res.status(400).json({ message: 'The allocated marks must equal the total mark budget.' });
        return;
    }

    const userPrompt = `
        INPUT PARAMETERS:
        - Target Syllabus Topics: ${topics.join(', ')}
        - Total Test Mark Budget: ${totalMarks}
        - MCQ Allocation: ${mcqAllocation}
        - Standard Free-Response Allocation: ${sfrAllocation}
        - Data-Based Question Allocation: ${dbqAllocation}

        RULES FOR GENERATION:
        1. Blueprint Creation: Distribute the total marks across individual questions strictly adhering to the teacher's mark allocations for the three question types.
        2. Logic: Ensure a logical progression of topics and difficulty.
        3. Output Format: Output strictly in JSON matching this schema:

        {
          "Test_Blueprint": [
            {
              "question_number": 1,
              "topic": "Specific sub-topic from the inputs",
              "Question_Type": "MCQ", 
              "Style": "N/A",
              "marks": 1
            },
            {
              "question_number": 2,
              "topic": "Another specific sub-topic",
              "Question_Type": "Structured_Question",
              "Style": "Standard Free-Response", 
              "marks": 5
            },
            {
              "question_number": 3,
              "topic": "Another specific sub-topic",
              "Question_Type": "Structured_Question",
              "Style": "Data-Based Question", 
              "marks": 4
            }
          ]
        }
        `;

    const response = await azureClient.chat.completions.create({
      model: process.env.AZURE_OPENAI_MODEL || "gpt-5-mini", // Your specified Azure deployment model
      messages: [
        { role: "system", content: BASE_CONTEXT },
        { role: "user", content: userPrompt }
      ],
      response_format: testBlueprintResponseFormat as any
    });

    const content = response.choices[0]?.message.content;
    if (!content) {
      throw new Error("No content returned from Azure OpenAI");
    }

    const blueprintJSON = JSON.parse(content); //
    
    // Calculate if the LLM hallucinated the mark budget
    const generatedTotalMarks = blueprintJSON.Test_Blueprint.reduce(
      (sum: number, q: any) => sum + q.marks, 
      0
    );
    
    const budgetMismatch = generatedTotalMarks !== totalMarks; //

    res.status(200).json({
      blueprint: blueprintJSON.Test_Blueprint,
      budgetMismatch,
      expectedMarks: totalMarks,
      actualMarks: generatedTotalMarks
    });

  } catch (error) {
    console.error('Blueprint Generation Error:', error);
    res.status(500).json({ message: 'Failed to generate blueprint' });
  }
});

// Helper function for exponential backoff
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

const uploadToCloudinary = async (temporaryImageUrl: string): Promise<string | null> => {
  try {
    // Cloudinary can accept a remote URL directly
    const uploadResult = await cloudinary.uploader.upload(temporaryImageUrl, {
      folder: 'ib-science-generator/assets', // Keeps your cloud storage organized
      resource_type: 'image',
    });
    
    return uploadResult.secure_url; // This is the permanent link
  } catch (error) {
    console.error("Cloudinary Upload Error:", error);
    return null;
  }
};

// Helper to process images in the background and generate GPT-Image prompts
const processVisualAssetsInBackground = async (savedQuestionObj: Record<string, any>, sendEvent: (event: string, data: any) => void) => {
  
  // 1. Re-fetch the active Mongoose document
  let dbDocument;
  if (savedQuestionObj.Question_Type === "MCQ") {
    dbDocument = await MCQ.findById(savedQuestionObj._id);
  } else if (savedQuestionObj.Question_Type === "Structured_Question") {
    dbDocument = await StructuredQuestion.findById(savedQuestionObj._id);
  }

  if (!dbDocument) {
    console.error(`Could not find document ${savedQuestionObj._id} for background processing.`);
    return;
  }

  let needsUpdate = false;

  const processAssetsArray = async (assets: any[]) => {
    if (!assets || !Array.isArray(assets)) return;
    
    for (const asset of assets) {
      // Skip Azure prompt rewrite if image_data is already a URL or if a manual JSON import already supplied generated_prompt without raw image_data
      if (
        asset.type === 'image' &&
        asset.image_data &&
        !asset.image_data.startsWith('http')
      ) {
        try {
          sendEvent('image_processing_started', { 
            questionId: dbDocument._id,
            message: 'Generating image prompt...' 
          });

          // Generate the optimized prompt
          const promptResponse = await azureClient.chat.completions.create({
            model: process.env.AZURE_OPENAI_MODEL || "gpt-5-mini", 
            messages: [
              { role: "system", content: getVisualAssetPrompt(asset.image_data) }
            ]
          });
          
          const optimizedPrompt = promptResponse.choices[0]?.message.content?.trim();
          
          // 2. Attach the prompt directly to the Mongoose document's asset
          asset.generated_prompt = optimizedPrompt; 
          asset.image_data = undefined; // Placeholder
          needsUpdate = true;

          sendEvent('image_prompt_ready', {
            questionId: dbDocument._id,
            generated_prompt: optimizedPrompt
          });

          try {
            sendEvent('image_generation_started', { 
                questionId: dbDocument._id,
                message: 'Generating final image...' 
            });

            // 1. Generate the Image (Uncomment when gpt-image-1-mini is available) 
            /*
            const imageResponse = await azureClient.images.generate({
                model: "gpt-image-1-mini", 
                prompt: optimizedPrompt,
                n: 1,
                size: "480x480"
            });
            const tempImageUrl = imageResponse.data[0].url;
            */

            // MOCK FOR NOW: Use a placeholder to test your Cloudinary upload flow immediately
            const tempImageUrl = "https://via.placeholder.com/1024";

            if (!tempImageUrl) throw new Error("No image URL returned from API");

            sendEvent('image_upload_started', { 
                questionId: dbDocument._id,
                message: 'Uploading to secure cloud storage...' 
            });

            // 2. Upload to Cloudinary to get a permanent URL 
            const permanentUrl = await uploadToCloudinary(tempImageUrl);

            if (!permanentUrl) throw new Error("Cloudinary upload failed");

            // 3. Update the Mongoose document with the permanent URL 
            asset.image_data = permanentUrl; 
            needsUpdate = true;

            // 4. Notify frontend that the final image is ready to render 
            sendEvent('image_ready', {
                questionId: dbDocument._id,
                imageUrl: permanentUrl
            });

            } catch (imageError) {
            console.error("Image generation or upload failed:", imageError);
            sendEvent('error', { 
                questionId: dbDocument._id,
                message: 'Failed to generate or upload the final image.'
            });
            
            // Graceful failure: leave the text prompt intact, set image_data to null.
            // (Your newly updated Mongoose schema will accept this!)
            asset.image_data = null;
            needsUpdate = true;
            }

        } catch (error) {
          console.error("Failed to process visual asset:", error);
          asset.generated_prompt = "Error generating prompt.";
          asset.image_data = null;
          needsUpdate = true;
        }
      }
    }
  };

  // 3. Traverse the DB Document's Stem
  if (dbDocument.Stem && dbDocument.Stem.assets) {
    await processAssetsArray(dbDocument.Stem.assets);
  }

  // 4. Traverse the DB Document's Parts (for Structured Questions)
  if (savedQuestionObj.Question_Type === "Structured_Question") {
    // Cast to any locally to bypass the strict Mongoose Document union type
    const structuredDoc = dbDocument as any; 
    
    if (structuredDoc.Parts && Array.isArray(structuredDoc.Parts)) {
      for (const part of structuredDoc.Parts) {
        if (part.assets) {
          await processAssetsArray(part.assets);
        }
      }
    }
  }

  // 5. Save the valid Mongoose document
  if (needsUpdate) {
    dbDocument.markModified('Stem.assets');
    
    // Use the string check to safely isolate the Structured Question logic
    if (savedQuestionObj.Question_Type === "Structured_Question") {
      dbDocument.markModified('Parts');
    }
    
    await dbDocument.save();
  }
};

router.post('/questions', requireAuth, async (req: Request, res: Response): Promise<void> => {
  const { blueprint } = req.body;

  if (!blueprint || !Array.isArray(blueprint)) {
    res.status(400).json({ message: 'Invalid or missing blueprint array' });
    return;
  }

  // 1. Set up SSE Headers
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  
  // Flush headers immediately to establish the stream
  res.flushHeaders(); 

  // Helper to send formatted SSE messages
  const sendEvent = (event: string, data: any) => {
    res.write(`event: ${event}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };

  try {
    sendEvent('status', { message: 'Starting question generation...' });

    const generatedQuestions = [];

    // 2. Iterate through the blueprint
    for (let i = 0; i < blueprint.length; i++) {
      const item = blueprint[i];
      sendEvent('progress', { 
        message: `Generating question ${item.question_number} of ${blueprint.length}...`,
        current: item.question_number,
        total: blueprint.length
      });

      let retries = 0;
      const maxRetries = 3;
      let success = false;
      let questionData: Record<string, any> | null = null;

      // 3. Exponential Backoff Loop
      while (!success && retries < maxRetries) {
        try {
            // 1. Dynamically select Prompt and Schema based on Question_Type
            let userPrompt = "";
            let currentResponseFormat: any;

            if (item.Question_Type === "MCQ") {
            userPrompt = getMCQPrompt(item.topic);
            currentResponseFormat = mcqResponseFormat;
            } else if (item.Question_Type === "Structured_Question") {
            userPrompt = getStructuredPrompt(item.topic, item.Style, item.marks);
            currentResponseFormat = structuredQuestionResponseFormat;
            } else {
            throw new Error(`Unknown Question_Type: ${item.Question_Type}`);
            }

            // 2. Make the LLM Call
            const response = await azureClient.chat.completions.create({
            model: process.env.AZURE_OPENAI_MODEL || "gpt-5-mini",
            messages: [
                { role: "system", content: BASE_CONTEXT },
                { role: "user", content: userPrompt }
            ],
            response_format: currentResponseFormat
            });

            const content = response.choices[0]?.message.content;
            if (!content) {
            throw new Error("No content returned from Azure OpenAI");
            }

            // 3. Parse and merge with blueprint metadata
            let parsedQuestion = JSON.parse(content);

            // 4. Save the base question immediately (Fast return for the text)
            questionData = await QuestionService.saveGeneratedQuestion(item, parsedQuestion);

            // 5. Fire off the background task for visual assets without awaiting it
            // This prevents blocking the loop for the next question
            if (questionData) {
                processVisualAssetsInBackground(questionData, sendEvent).catch(err => 
                    console.error(`Background asset processing failed for question ${questionData?._id}:`, err)
                );
            }
            
            success = true; 
        } catch (error: any) {
          if (error.status === 429) {
            retries++;
            const backoffTime = Math.pow(2, retries) * 1000; // 2s, 4s, 8s
            sendEvent('warning', { message: `Rate limit hit. Retrying in ${backoffTime/1000}s...` });
            await delay(backoffTime);
          } else {
            throw error; // If it's not a rate limit, break the loop and fail
          }
        }
      }

      if (!success) {
         throw new Error(`Failed to generate question ${item.question_number} after ${maxRetries} retries.`);
      }

      generatedQuestions.push(questionData);
      
      // Optionally stream the completed question to the frontend immediately!
      sendEvent('question_ready', { question: questionData });
    }

    // 4. Close the stream successfully
    sendEvent('complete', { 
      message: 'All questions generated successfully.',
      results: generatedQuestions 
    });
    res.end();

  } catch (error: any) {
    console.error('Question Generation Error:', error);
    sendEvent('error', { message: error.message || 'An error occurred during generation.' });
    res.end();
  }
});

router.post('/import', requireAuth, async (req: Request, res: Response): Promise<void> => {
  try {
    const questionData = req.body;

    if (!questionData || !questionData.Question_Type) {
      res.status(400).json({ message: 'Invalid JSON: Missing Question_Type' });
      return;
    }

    let savedQuestion;

    // 1. Save to the correct Mongoose Collection
    if (questionData.Question_Type === "MCQ") {
      savedQuestion = await MCQ.create(questionData);
    } else if (questionData.Question_Type === "Structured_Question") {
      savedQuestion = await StructuredQuestion.create(questionData);
    } else {
      res.status(400).json({ message: `Unsupported Question Type: ${questionData.Question_Type}` });
      return;
    }

    // 2. Fire off the background visual asset processor!
    // We pass a dummy 'sendEvent' function since this isn't an active SSE stream
    processVisualAssetsInBackground(savedQuestion, (event, data) => {
      console.log(`[Import Background Asset Event] ${event}`);
    }).catch(err => console.error("Asset processing failed during import:", err));

    // 3. Return the saved document so the frontend can render it
    res.status(201).json({ 
      message: 'Question imported successfully!', 
      question: savedQuestion 
    });

  } catch (error: any) {
    console.error('Import Error:', error);
    res.status(500).json({ message: 'Failed to import question', error: error.message });
  }
});

export default router;